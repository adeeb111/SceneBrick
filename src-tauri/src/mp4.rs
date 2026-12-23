// The browser writes a recording in pieces, each with its own small list of frames, and no length for the whole: players
// show 0:00 and can't skip around. This makes it an ordinary MP4 where it lies: one list of all frames is added at the
// end and the pieces' own lists are marked as free space. The pictures themselves are not moved, so a long take is done
// at once.
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

type Res<T> = Result<T, String>;

struct Frame {
    at: u64,
    size: u32,
    len: u32,
    /// How much later than its turn it is shown.
    later: i32,
    /// A player can start here.
    key: bool,
}

fn u32_at(b: &[u8], i: usize) -> Res<u32> {
    b.get(i..i + 4).map(|v| u32::from_be_bytes([v[0], v[1], v[2], v[3]])).ok_or_else(|| "cut short".into())
}
fn u64_at(b: &[u8], i: usize) -> Res<u64> {
    Ok((u64::from(u32_at(b, i)?) << 32) | u64::from(u32_at(b, i + 4)?))
}

/// The boxes in `b`: their names and what is in them.
fn boxes(b: &[u8]) -> Res<Vec<(&[u8], &[u8])>> {
    let (mut out, mut i) = (vec![], 0);
    while i < b.len() {
        let size = u32_at(b, i)? as usize;
        if size < 8 || i + size > b.len() {
            return Err("not a box".into());
        }
        out.push((&b[i + 4..i + 8], &b[i + 8..i + size]));
        i += size;
    }
    Ok(out)
}
fn child<'a>(b: &'a [u8], name: &[u8]) -> Res<&'a [u8]> {
    boxes(b)?.into_iter().find(|x| x.0 == name).map(|x| x.1).ok_or_else(|| format!("no {}", String::from_utf8_lossy(name)))
}
fn make(name: &[u8], body: &[u8]) -> Vec<u8> {
    let mut v = ((body.len() + 8) as u32).to_be_bytes().to_vec();
    v.extend_from_slice(name);
    v.extend_from_slice(body);
    v
}

/// A table with one count and its rows, as every list of frames is kept.
fn table(name: &[u8], rows: usize, body: impl IntoIterator<Item = u32>) -> Vec<u8> {
    let mut v = vec![0; 4];
    v.extend_from_slice(&(rows as u32).to_be_bytes());
    v.extend(body.into_iter().flat_map(u32::to_be_bytes));
    make(name, &v)
}
/// Equal values in a row as (how many, value).
fn runs(values: impl Iterator<Item = u32>) -> Vec<u32> {
    let mut out: Vec<u32> = vec![];
    for v in values {
        let n = out.len();
        if n > 0 && out[n - 1] == v {
            out[n - 2] += 1;
        } else {
            out.extend([1, v]);
        }
    }
    out
}

/// The frames of one piece. `from`: where its list starts in the file. `usual`: what `trex` says where nothing else does.
fn piece(moof: &[u8], from: u64, usual: &[u32; 3], frames: &mut Vec<Frame>) -> Res<u64> {
    let trafs: Vec<_> = boxes(moof)?.into_iter().filter(|b| b.0 == b"traf").collect();
    let [(_, traf)] = trafs[..] else { return Err("not one track".into()) };
    let tfhd = child(traf, b"tfhd")?;
    let has = u32_at(tfhd, 0)? & 0xFF_FFFF;
    let mut i = 8;
    let mut next = |bytes: usize| {
        i += bytes;
        i - bytes
    };
    let base = if has & 1 != 0 { u64_at(tfhd, next(8))? } else { from };
    if has & 2 != 0 {
        next(4);
    }
    let mut usual = *usual;
    for (k, bit) in [8, 0x10, 0x20].into_iter().enumerate() {
        if has & bit != 0 {
            usual[k] = u32_at(tfhd, next(4))?;
        }
    }
    let tfdt = child(traf, b"tfdt")?;
    let start = if tfdt.first() == Some(&1) { u64_at(tfdt, 4)? } else { u64::from(u32_at(tfdt, 4)?) };
    let mut at = base;
    for (_, trun) in boxes(traf)?.into_iter().filter(|b| b.0 == b"trun") {
        let has = u32_at(trun, 0)? & 0xFF_FFFF;
        let count = u32_at(trun, 4)?;
        let mut i = 8;
        let mut next = || -> Res<u32> {
            i += 4;
            u32_at(trun, i - 4)
        };
        if has & 1 != 0 {
            at = base.checked_add_signed(i64::from(next()? as i32)).ok_or("bad place")?;
        }
        let first = if has & 4 != 0 { Some(next()?) } else { None };
        for n in 0..count {
            let len = if has & 0x100 != 0 { next()? } else { usual[0] };
            let size = if has & 0x200 != 0 { next()? } else { usual[1] };
            let flags = if has & 0x400 != 0 { next()? } else { first.filter(|_| n == 0).unwrap_or(usual[2]) };
            let later = if has & 0x800 != 0 { next()? as i32 } else { 0 };
            frames.push(Frame { at, size, len, later, key: flags & 0x1_0000 == 0 });
            at += u64::from(size);
        }
    }
    Ok(start)
}

/// `body` (mvhd, tkhd or mdhd) with this length. Where the length stands depends on the box and its version.
fn with_length(body: &[u8], old: usize, new: usize, length: u64) -> Res<Vec<u8>> {
    let mut v = body.to_vec();
    if v.first() == Some(&1) {
        v.get_mut(new..new + 8).ok_or("cut short")?.copy_from_slice(&length.to_be_bytes());
    } else {
        v.get_mut(old..old + 4).ok_or("cut short")?.copy_from_slice(&u32::try_from(length).unwrap_or(u32::MAX).to_be_bytes());
    }
    Ok(v)
}
/// Ticks a second of an mvhd or mdhd.
fn ticks(body: &[u8]) -> Res<u64> {
    Ok(u64::from(u32_at(body, if body.first() == Some(&1) { 20 } else { 12 })?.max(1)))
}

/// The list for the whole take, from the one at its start (which has the kind of video, but no frames).
fn whole(moov: &[u8], frames: &[Frame]) -> Res<Vec<u8>> {
    let mvhd = child(moov, b"mvhd")?;
    let mdia = child(child(moov, b"trak")?, b"mdia")?;
    let total: u64 = frames.iter().map(|f| u64::from(f.len)).sum();
    let shown = total * ticks(mvhd)? / ticks(child(mdia, b"mdhd")?)?;

    let n = frames.len();
    let mut lists = make(b"stsd", child(child(child(mdia, b"minf")?, b"stbl")?, b"stsd")?);
    let len = runs(frames.iter().map(|f| f.len));
    lists.extend(table(b"stts", len.len() / 2, len));
    if frames.iter().any(|f| f.later != 0) {
        let later = runs(frames.iter().map(|f| f.later as u32));
        let mut t = table(b"ctts", later.len() / 2, later);
        /* version 1: the numbers can be below zero */
        t[8] = 1;
        lists.extend(t);
    }
    let keys: Vec<u32> = frames.iter().zip(1..).filter(|f| f.0.key).map(|f| f.1).collect();
    lists.extend(table(b"stss", keys.len(), keys));
    /* every frame by itself: simple, and a few MB for hours of video */
    lists.extend(table(b"stsc", 1, [1, 1, 1]));
    let sizes: Vec<u32> = [n as u32].into_iter().chain(frames.iter().map(|f| f.size)).collect();
    lists.extend(table(b"stsz", 0, sizes));
    lists.extend(table(b"co64", n, frames.iter().flat_map(|f| [(f.at >> 32) as u32, f.at as u32])));

    let again = |b: &[u8], name: &[u8], new: &dyn Fn(&[u8]) -> Res<Vec<u8>>| -> Res<Vec<u8>> {
        let mut out = vec![];
        for (k, v) in boxes(b)? {
            out.extend(if k == name { new(v)? } else { make(k, v) });
        }
        Ok(out)
    };
    let mdhd = |v: &[u8]| Ok(make(b"mdhd", &with_length(v, 16, 24, total)?));
    let minf = |v: &[u8]| Ok(make(b"minf", &again(v, b"stbl", &|_| Ok(make(b"stbl", &lists)))?));
    let mdia = |v: &[u8]| Ok(make(b"mdia", &again(&again(v, b"mdhd", &mdhd)?, b"minf", &minf)?));
    let tkhd = |v: &[u8]| Ok(make(b"tkhd", &with_length(v, 20, 28, shown)?));
    let trak = |v: &[u8]| Ok(make(b"trak", &again(&again(v, b"tkhd", &tkhd)?, b"mdia", &mdia)?));
    let mvhd = |v: &[u8]| Ok(make(b"mvhd", &with_length(v, 16, 24, shown)?));
    let body = again(&again(&again(moov, b"mvhd", &mvhd)?, b"trak", &trak)?, b"mvex", &|_| Ok(vec![]))?;
    Ok(make(b"moov", &body))
}

/// Changes the file only once everything in it was understood. Anything unusual (sound, a last piece cut short by a
/// crash) leaves it as it is: it still plays.
pub fn index(path: &Path) -> Res<()> {
    let io = |e: std::io::Error| e.to_string();
    let mut f = File::options().read(true).write(true).open(path).map_err(io)?;
    let end = f.metadata().map_err(io)?.len();
    let (mut at, mut moov, mut pieces) = (0u64, None::<(u64, Vec<u8>)>, vec![]);
    let mut old = None;
    while at < end {
        let mut head = [0u8; 16];
        f.seek(SeekFrom::Start(at)).map_err(io)?;
        f.read_exact(&mut head[..8]).map_err(io)?;
        let (mut size, mut skip) = (u64::from(u32_at(&head, 0)?), 8);
        if size == 1 {
            f.read_exact(&mut head[8..]).map_err(io)?;
            size = u64_at(&head, 8)?;
            skip = 16;
        }
        if size < skip || size > end - at {
            return Err("cut short".into());
        }
        let name = &head[4..8];
        if name == b"moov" || name == b"moof" {
            if skip != 8 || size > 64 << 20 {
                return Err("a list too long".into());
            }
            let mut body = vec![0; (size - skip) as usize];
            f.read_exact(&mut body).map_err(io)?;
            if name == b"moof" {
                pieces.push((at, body));
            } else if let Some(was) = moov.replace((at, body)) {
                /* two are there when it stopped right after the new one was written: the old one is for pieces, the new not */
                let half = child(&was.1, b"mvex").is_ok() && moov.as_ref().is_some_and(|m| child(&m.1, b"mvex").is_err());
                if !half || old.replace(was.0).is_some() {
                    return Err("two lists".into());
                }
            }
        }
        at += size;
    }
    let (first, moov) = moov.ok_or("no list")?;
    let mut free = |at: u64| f.seek(SeekFrom::Start(at + 4)).and_then(|_| f.write_all(b"free")).map_err(io);
    /* stopped halfway through the marking below (a power cut): the list for all of it is there, the rest is marked now */
    if child(&moov, b"mvex").is_err() && !(pieces.is_empty() && old.is_none()) {
        old.into_iter().chain(pieces.iter().map(|p| p.0)).try_for_each(&mut free)?;
        return f.sync_all().map_err(io);
    }
    if boxes(&moov)?.iter().filter(|b| b.0 == b"trak").count() != 1 {
        return Err("not one track".into());
    }
    let trex = child(child(&moov, b"mvex")?, b"trex")?;
    let usual = [u32_at(trex, 12)?, u32_at(trex, 16)?, u32_at(trex, 20)?];
    let mut frames: Vec<Frame> = vec![];
    let (mut zero, mut sum) = (None, 0u64);
    for (at, body) in &pieces {
        let had = frames.len();
        let start = piece(body, *at, &usual, &mut frames)?;
        let start = start.saturating_sub(*zero.get_or_insert(start));
        /* the last frame of a piece lasts until the next piece starts */
        if had > 0 {
            let last = &mut frames[had - 1];
            let len = i64::from(last.len) + start as i64 - sum as i64;
            let fixed = u32::try_from(len).unwrap_or(last.len);
            sum = sum - u64::from(last.len) + u64::from(fixed);
            last.len = fixed;
        }
        sum += frames[had..].iter().map(|f| u64::from(f.len)).sum::<u64>();
    }
    if frames.is_empty() || frames.iter().any(|f| f.at + u64::from(f.size) > end) {
        return Err("no frames".into());
    }
    let new = whole(&moov, &frames)?;
    /* the new list is safely there before the old ones go */
    f.seek(SeekFrom::End(0)).map_err(io)?;
    if let Err(e) = f.write_all(&new).and_then(|()| f.sync_all()) {
        let _ = f.set_len(end);
        return Err(io(e));
    }
    let mut free = |at: u64| f.seek(SeekFrom::Start(at + 4)).and_then(|_| f.write_all(b"free")).map_err(io);
    std::iter::once(first).chain(pieces.iter().map(|p| p.0)).try_for_each(&mut free)?;
    f.sync_all().map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full(b: &[u8], flags: u32, rest: &[u32]) -> Vec<u8> {
        let mut v = flags.to_be_bytes().to_vec();
        v.extend(rest.iter().flat_map(|n| n.to_be_bytes()));
        make(b, &v)
    }
    /// A take as the browser writes it: a list without frames, then pieces of three frames, 100 ticks each.
    fn take(pieces: u32) -> Vec<u8> {
        let stbl = make(b"stbl", &[full(b"stsd", 0, &[0]), full(b"stts", 0, &[0])].concat());
        let mdia = make(b"mdia", &[full(b"mdhd", 0, &[0, 0, 1000, 0, 0]), make(b"minf", &stbl)].concat());
        let trak = make(b"trak", &[full(b"tkhd", 3, &[0, 0, 1, 0, 0, 0]), mdia].concat());
        let mvex = make(b"mvex", &full(b"trex", 0, &[1, 1, 0, 0, 0]));
        let mut v = make(b"ftyp", b"isom");
        v.extend(make(b"moov", &[full(b"mvhd", 0, &[0, 0, 500, 0, 0]), trak, mvex].concat()));
        for p in 0..pieces {
            let traf = |to: u32| {
                let run = full(b"trun", 0x305, &[3, to, 0x0200_0000, 100, 5, 100, 6, 100, 7]);
                make(b"traf", &[full(b"tfhd", 0x2_0020, &[1, 0x0101_0000]), full(b"tfdt", 0, &[p * 310]), run].concat())
            };
            let size = make(b"moof", &traf(0)).len() as u32;
            v.extend(make(b"moof", &traf(size + 8)));
            v.extend(make(b"mdat", &[p as u8; 18]));
        }
        v
    }

    #[test]
    fn a_take_gets_its_length_and_all_its_frames() {
        let p = std::env::temp_dir().join(format!("sb-mp4-{}.mp4", crate::library::now_ms()));
        let raw = take(2);
        std::fs::write(&p, &raw).unwrap();
        index(&p).unwrap();
        let got = std::fs::read(&p).unwrap();
        let top = boxes(&got).unwrap();
        let names: Vec<_> = top.iter().map(|b| String::from_utf8_lossy(b.0).to_string()).collect();
        assert_eq!(names, ["ftyp", "free", "free", "mdat", "free", "mdat", "moov"]);
        let moov = top.last().unwrap().1;
        /* 3 frames, a gap of 10 ticks before the next piece, 3 frames: 610 of 1000, in ticks of 500 */
        assert_eq!(u32_at(child(moov, b"mvhd").unwrap(), 16).unwrap(), 305);
        assert!(child(moov, b"mvex").is_err());
        let mdia = child(child(moov, b"trak").unwrap(), b"mdia").unwrap();
        assert_eq!(u32_at(child(mdia, b"mdhd").unwrap(), 16).unwrap(), 610);
        let stbl = child(child(mdia, b"minf").unwrap(), b"stbl").unwrap();
        let nums = |n: &[u8]| child(stbl, n).unwrap()[4..].chunks(4).map(|c| u32_at(c, 0).unwrap()).collect::<Vec<_>>();
        assert_eq!(nums(b"stts"), [3, 2, 100, 1, 110, 3, 100]);
        assert_eq!(nums(b"stss"), [2, 1, 4]);
        assert_eq!(nums(b"stsz"), [0, 6, 5, 6, 7, 5, 6, 7]);
        /* each frame is found where its bytes are */
        let places = nums(b"co64");
        assert_eq!(got[places[2] as usize], 0);
        assert_eq!(got[places[8] as usize..][..18], [1; 18]);
        /* a power cut while the old lists were marked: the next go ends it */
        let mut half = got.clone();
        let second = half.windows(4).rposition(|w| w == b"free").unwrap();
        half[second..second + 4].copy_from_slice(b"moof");
        std::fs::write(&p, &half).unwrap();
        index(&p).unwrap();
        assert!(std::fs::read(&p).unwrap() == got);
        /* or right after the new list was written: any of the old ones is still there */
        let marks: Vec<usize> = got.windows(4).enumerate().filter(|(_, w)| w == b"free").map(|(i, _)| i).collect();
        for bits in 1..1 << marks.len() {
            let mut half = got.clone();
            for (n, &i) in marks.iter().enumerate().filter(|(n, _)| bits >> n & 1 == 1) {
                half[i..i + 4].copy_from_slice(if n == 0 { b"moov" } else { b"moof" });
            }
            std::fs::write(&p, &half).unwrap();
            index(&p).unwrap();
            assert!(std::fs::read(&p).unwrap() == got, "{bits:b}");
        }
        /* a second go finds nothing to do, and one cut short stays as it was */
        assert!(index(&p).is_err());
        std::fs::write(&p, &raw[..raw.len() - 4]).unwrap();
        assert!(index(&p).is_err());
        assert_eq!(std::fs::read(&p).unwrap(), raw[..raw.len() - 4]);
        let _ = std::fs::remove_file(&p);
    }

    /// A real recording, by hand: SB_TAKE=file cargo test real_take -- --ignored
    #[test]
    #[ignore]
    fn real_take() {
        index(Path::new(&std::env::var("SB_TAKE").unwrap())).unwrap();
    }
}
