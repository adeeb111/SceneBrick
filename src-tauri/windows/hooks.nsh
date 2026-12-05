; SceneBrick's place in Windows, all per user (HKCU, no admin):
;  - right-click on any picture: Quick view, Edit, Add to the collection, Batch (several pictures at once too)
;  - Send to > SceneBrick Batch
;  - "Open with" lists SceneBrick for pictures
;  - Default apps can offer SceneBrick as the picture editor (the person chooses it there)
;  - .scenebrick project files open in SceneBrick
!macro NSIS_HOOK_POSTINSTALL
  !ifndef SB_IMG
  !define SB_IMG "Software\Classes\SystemFileAssociations\image\shell"
  !endif
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.View" "" "Quick view"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.View" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.View\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --view "%1"'
  WriteRegStr HKCU "${SB_IMG}\SceneBrick" "" "Edit with SceneBrick"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --edit "%1"'
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.Add" "" "Add to SceneBrick"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.Add" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  ; shown for a selection of any size (Windows still starts SceneBrick once per picture: the running copy gathers them)
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.Add" "MultiSelectModel" "Player"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.Add\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --add "%1"'
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.Batch" "" "Batch with SceneBrick"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.Batch" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.Batch" "MultiSelectModel" "Player"
  WriteRegStr HKCU "${SB_IMG}\SceneBrick.Batch\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --batch "%1"'
  CreateShortCut "$SENDTO\SceneBrick Batch.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--batch" "$INSTDIR\${MAINBINARYNAME}.exe" 0

  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "SceneBrick"
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".png" ""
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".jpg" ""
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".jpeg" ""
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".bmp" ""
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".gif" ""
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".webp" ""

  WriteRegStr HKCU "Software\Classes\SceneBrick.Image" "" "Picture"
  WriteRegStr HKCU "Software\Classes\SceneBrick.Image\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "Software\Classes\SceneBrick.Image\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.png\OpenWithProgids" "SceneBrick.Image" ""
  WriteRegStr HKCU "Software\Classes\.jpg\OpenWithProgids" "SceneBrick.Image" ""
  WriteRegStr HKCU "Software\Classes\.jpeg\OpenWithProgids" "SceneBrick.Image" ""
  WriteRegStr HKCU "Software\Classes\.bmp\OpenWithProgids" "SceneBrick.Image" ""
  WriteRegStr HKCU "Software\Classes\.gif\OpenWithProgids" "SceneBrick.Image" ""
  WriteRegStr HKCU "Software\Classes\.webp\OpenWithProgids" "SceneBrick.Image" ""

  WriteRegStr HKCU "Software\SceneBrick\Capabilities" "ApplicationName" "SceneBrick"
  WriteRegStr HKCU "Software\SceneBrick\Capabilities" "ApplicationDescription" "Capture. Create. Animate."
  WriteRegStr HKCU "Software\SceneBrick\Capabilities\FileAssociations" ".png" "SceneBrick.Image"
  WriteRegStr HKCU "Software\SceneBrick\Capabilities\FileAssociations" ".jpg" "SceneBrick.Image"
  WriteRegStr HKCU "Software\SceneBrick\Capabilities\FileAssociations" ".jpeg" "SceneBrick.Image"
  WriteRegStr HKCU "Software\SceneBrick\Capabilities\FileAssociations" ".bmp" "SceneBrick.Image"
  WriteRegStr HKCU "Software\SceneBrick\Capabilities\FileAssociations" ".gif" "SceneBrick.Image"
  WriteRegStr HKCU "Software\SceneBrick\Capabilities\FileAssociations" ".webp" "SceneBrick.Image"
  WriteRegStr HKCU "Software\RegisteredApplications" "SceneBrick" "Software\SceneBrick\Capabilities"

  WriteRegStr HKCU "Software\Classes\.scenebrick" "" "SceneBrick.Project"
  WriteRegStr HKCU "Software\Classes\SceneBrick.Project" "" "SceneBrick project"
  WriteRegStr HKCU "Software\Classes\SceneBrick.Project\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "Software\Classes\SceneBrick.Project\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\SceneBrick"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\SceneBrick.View"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\SceneBrick.Add"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\SceneBrick.Batch"
  Delete "$SENDTO\SceneBrick Batch.lnk"
  DeleteRegKey HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegKey HKCU "Software\Classes\SceneBrick.Image"
  DeleteRegKey HKCU "Software\Classes\SceneBrick.Project"
  DeleteRegKey HKCU "Software\Classes\.scenebrick"
  DeleteRegValue HKCU "Software\Classes\.png\OpenWithProgids" "SceneBrick.Image"
  DeleteRegValue HKCU "Software\Classes\.jpg\OpenWithProgids" "SceneBrick.Image"
  DeleteRegValue HKCU "Software\Classes\.jpeg\OpenWithProgids" "SceneBrick.Image"
  DeleteRegValue HKCU "Software\Classes\.bmp\OpenWithProgids" "SceneBrick.Image"
  DeleteRegValue HKCU "Software\Classes\.gif\OpenWithProgids" "SceneBrick.Image"
  DeleteRegValue HKCU "Software\Classes\.webp\OpenWithProgids" "SceneBrick.Image"
  DeleteRegValue HKCU "Software\RegisteredApplications" "SceneBrick"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SceneBrick"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

; after the files are gone (and past the "is it running?" question, which can still cancel the uninstall)
!macro NSIS_HOOK_POSTUNINSTALL
  ; Print Screen goes back to what Windows had before SceneBrick took it (kept in Software\SceneBrick, removed after it)
  Push $0
  ReadRegStr $0 HKCU "Software\SceneBrick" "PrintScreenWas"
  StrCmp $0 "" sb_prtsc_done
  StrCmp $0 "unset" 0 sb_prtsc_value
  DeleteRegValue HKCU "Control Panel\Keyboard" "PrintScreenKeyForSnippingEnabled"
  Goto sb_prtsc_done
  sb_prtsc_value:
  IntOp $0 $0 + 0
  WriteRegDWORD HKCU "Control Panel\Keyboard" "PrintScreenKeyForSnippingEnabled" $0
  sb_prtsc_done:
  Pop $0
  DeleteRegKey HKCU "Software\SceneBrick"
!macroend
