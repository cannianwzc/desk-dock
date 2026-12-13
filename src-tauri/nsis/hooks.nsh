; DeskDock NSIS 安装/卸载钩子：
; 1. 安装完成页增加「开机自动启动 DeskDock」复选框（支持中英文界面，位置与默认复选框严格对齐）
; 2. 静默安装支持 /AUTOSTART 参数自动写入开机启动项
; 3. 卸载时由 Tauri 内置 Section Uninstall 自动移除 HKCU\...\Run\DeskDock

Var AutoStartCheckbox
Var AutoStartState
Var AutoStartFlag
Var AutoStartExisting

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW DeskDockFinishShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE DeskDockFinishLeave

  Function DeskDockFinishShow
    ; 仅在非重启提示模式下显示开机自启复选框
    ${IfNot} ${RebootFlag}
      ${If} $LANGUAGE == 2052
        ${NSD_CreateCheckbox} 120u 130u 195u 10u "开机自动启动 ${PRODUCTNAME}"
      ${Else}
        ${NSD_CreateCheckbox} 120u 130u 195u 10u "Launch ${PRODUCTNAME} on Windows startup"
      ${EndIf}
      Pop $AutoStartCheckbox
      SetCtlColors $AutoStartCheckbox "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"

      ; 覆盖升级时沿用原自启状态；全新安装默认勾选，用户可按需取消
      ${If} $ExistingVersion != ""
        ReadRegStr $AutoStartExisting HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
        ${If} $AutoStartExisting != ""
          SendMessage $AutoStartCheckbox ${BM_SETCHECK} ${BST_CHECKED} 0
        ${EndIf}
      ${Else}
        SendMessage $AutoStartCheckbox ${BM_SETCHECK} ${BST_CHECKED} 0
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function DeskDockFinishLeave
    ${IfNot} ${RebootFlag}
      ${NSD_GetState} $AutoStartCheckbox $AutoStartState
      ${If} $AutoStartState = ${BST_CHECKED}
        WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
      ${Else}
        DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 静默或被动安装时可通过 /AUTOSTART 参数启用开机自启；已有启动项在升级安装时同步更新最新安装路径
  ${If} $PassiveMode = 1
  ${OrIf} ${Silent}
    ${GetOptions} $InstallerArgs "/AUTOSTART" $AutoStartFlag
    ${IfNot} ${Errors}
      WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
    ${Else}
      ReadRegStr $AutoStartExisting HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
      ${If} $AutoStartExisting != ""
        WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
