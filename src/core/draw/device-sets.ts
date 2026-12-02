// Which icons the Device menu offers, by the packs the view has on (Adeeb 2026-11-29: "a normal office worker
// shouldn't see this stuff, a coder will see different"). Everyone gets the everyday set; the Network pack adds
// transport, TDM, radio and timing, cabinets and operations; the Developer pack adds software pieces. "Show all icons"
// in the menu lists everything, and a drawing always shows the icons it already has, whatever the view.
import { GLYPH } from './glyphs';
/** Which icon packs are on: SceneBrick turns them on from the first-run "What do you do?" answer. */
export interface Prefs { packNetwork: 'on' | 'off'; packDev: 'on' | 'off' }
export const packsFor = (job: string): Prefs => ({ packNetwork: job === 'network' || job === 'it' ? 'on' : 'off', packDev: job === 'developer' ? 'on' : 'off' });

// software pieces for the Developer pack: line icons on the same 24 x 24 grid
Object.assign(GLYPH, {
  container: 'M3 7.5l9-4 9 4v9l-9 4-9-4zM3 7.5l9 4 9-4M12 11.5v9',
  api: 'M8 4C6 4 5 5 5 7v2.5c0 1.4-.8 2.5-2 2.5 1.2 0 2 1.1 2 2.5V17c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2.5c0 1.4.8 2.5 2 2.5-1.2 0-2 1.1-2 2.5V17c0 2-1 3-3 3',
  queue: 'M3 7h18v10H3zM8 7v10M13 7v10M18 7v10',
  webapp: 'M3 5h18v14H3zM3 9h18M6 7h.01M8.5 7h.01',
  codefile: 'M5 3h10l4 4v14H5zM15 3v4h4M10.5 11.5 8 14l2.5 2.5M13.5 11.5 16 14l-2.5 2.5',
  repo: 'M6 3.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4zM6 16.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4zM18 6.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4zM6 7.5v9M18 10.5c0 4-5 3.5-11.5 6.5',
  lambda: 'M7 4h3l8 16M12.6 10.5 7 20',
  cli: 'M3 5h18v14H3zM7 10l3 2-3 2M12.5 15h5',
  cache: 'M13 3 6 13h5l-1 8 7-10h-5z',
  printer: 'M7 8V3h10v5M7 17H3V8h18v9h-4M7 13h10v8H7zM17.5 10.5h.01',
  scanner: 'M3 13h18v6H3zM4 13 19 7M6.5 16h.01M10 16h6',
});

type Group = [string, [string, string][]];
const EVERYDAY: Group[] = [
  ['Everyday', [['pc', 'PC'], ['laptop', 'Laptop'], ['printer', 'Printer'], ['scanner', 'Scanner'], ['phone', 'Mobile'], ['server', 'Server'], ['database', 'Database'], ['cloud', 'Cloud'], ['internet', 'Internet'], ['wifi', 'Wi-Fi'], ['users', 'People'], ['camera', 'Camera']]],
  ['Places', [['building', 'Office'], ['house', 'House'], ['factory', 'Factory']]],
  ['People and transport', [['person', 'Person'], ['car', 'Car'], ['truck', 'Truck'], ['bus', 'Bus'], ['train', 'Train'], ['ship', 'Ship'], ['plane', 'Plane'], ['drone', 'Drone'], ['ambulance', 'Ambulance']]],
  ['Markers', [['warn', 'Warning'], ['ok', 'OK / done'], ['lock', 'Lock'], ['shield', 'Security'], ['key', 'Key']]],
  ['Weather', [['storm', 'Storm'], ['rain', 'Rain'], ['snow', 'Snow / ice'], ['sun', 'Heat / sun'], ['temp', 'Temperature'], ['humidity', 'Humidity']]],
  ['Flow', [['arrow', 'Arrow'], ['arrow2', 'Two-way arrow'], ['loop', 'Loop / return'], ['split', 'Split'], ['merge', 'Merge'], ['contra', 'Opposite directions'], ['stop', 'Stop / blocked']]],
];
const NETWORK: Group[] = [
  ['Network and transport', [['switch', 'Switch'], ['firewall', 'Firewall'], ['rack', 'Rack / DC'], ['loadbal', 'Load balancer'], ['olt', 'OLT'], ['ont', 'ONT'], ['splitter', 'PON splitter'], ['patch', 'Patch panel'], ['dwdm', 'DWDM / mux'], ['sfp', 'SFP / optic'], ['cpe', 'CPE / home router']]],
  ['TDM and utility', [['pbx', 'PBX'], ['chanbank', 'Channel bank'], ['rtu', 'RTU / IED'], ['relay', 'Protection relay'], ['adm', 'SDH / SONET ADM'], ['dacs', 'DACS / cross-connect']]],
  ['Radio and timing', [['tower', 'Tower / eNB / gNB'], ['receiver', 'Receiver'], ['gnss', 'GNSS / satellite dish'], ['gnssant', 'GNSS antenna'], ['ptpclock', 'PTP clock / GM'], ['sat', 'Satellite'], ['iot', 'Sensor / IoT']]],
  ['Sites, power and cabinets', [['cabinet', 'Cabinet'], ['roadside', 'Roadside cabinet'], ['pole', 'Pole'], ['power', 'Substation / power'], ['turbine', 'Wind turbine'], ['ups', 'UPS / battery']]],
  ['Operations', [['nms', 'NMS / monitoring'], ['sdn', 'SDN controller'], ['cut', 'Fibre cut'], ['sniff', 'Capture / sniffer'], ['bug', 'Bug / defect'], ['packet', 'Packet']]],
];
const DEVELOPER: Group[] = [
  ['Software', [['api', 'API'], ['container', 'Container'], ['queue', 'Queue / topic'], ['database', 'Database'], ['webapp', 'Web app'], ['lambda', 'Function'], ['cache', 'Cache'], ['repo', 'Git repo'], ['codefile', 'Code file'], ['cli', 'Terminal / CLI'], ['rack', 'Rack / DC'], ['bug', 'Bug'], ['nms', 'Monitoring']]],
];
// what the network view calls the everyday icons
const NET_NAMES: Record<string, string> = { wifi: 'Wireless', users: 'Users', person: 'Field engineer', lock: 'VPN / lock', key: 'Auth / key', ok: 'OK / verified' };

/** The groups the Device menu shows: the packs' own first (that is the work this view is for), then the everyday set. */
export function deviceGroups(p: Pick<Prefs, 'packNetwork' | 'packDev'>, all = false): Group[] {
  const net = all || p.packNetwork === 'on', dev = all || p.packDev === 'on';
  const seen = new Set<string>(), out: Group[] = [];
  const add = (g: Group[]) => { for (const [name, list] of g) { const l = list.filter(([id]) => !seen.has(id)); l.forEach(([id]) => seen.add(id)); if (l.length) out.push([name, l]); } };
  if (net) add(NETWORK);
  if (dev) add(DEVELOPER);
  // names follow the view's own packs, also when every icon is shown
  add(p.packNetwork === 'on' ? EVERYDAY.map(([g, l]) => [g, l.map(([id, n]) => [id, NET_NAMES[id] ?? n])] as Group) : EVERYDAY);
  return out;
}
/** A device's name as the picker shows it in this view (Wireless and Field engineer in the network view, Wi-Fi and
 *  Person elsewhere), so a placed item is labelled with the name that was picked. */
export const deviceName = (id: string, p: Pick<Prefs, 'packNetwork' | 'packDev'>) => deviceGroups(p, true).flatMap(g => g[1]).find(d => d[0] === id)?.[1] ?? id;
/** Whether "this view" shows fewer icons than all of them (if not, the picker needs no switch). */
export const viewHasFewer = (p: Pick<Prefs, 'packNetwork' | 'packDev'>) => deviceGroups(p).reduce((n, g) => n + g[1].length, 0) < deviceGroups(p, true).reduce((n, g) => n + g[1].length, 0);
