import React from "react";
// import { PlusPromoIcon } from "../../components/icons";
import { MainMenu } from "../../packages/excalidraw/index";
import { LanguageList } from "./LanguageList";
import { t } from "../../i18n";

export const AppMainMenu: React.FC<{
  setCollabDialogShown: (toggle: boolean) => any;
  isCollaborating: boolean;
  onAIDiagramClick: () => void;
  onSearchClick: () => void;
  onCommandPaletteClick: () => void;
  onCloudWorkspaceClick: () => void;
  onPresentationClick: () => void;
}> = React.memo((props) => {
  return (
    <MainMenu>
      <MainMenu.DefaultItems.NewScene />
      <MainMenu.DefaultItems.SwitchScene />
      <MainMenu.DefaultItems.LoadScene />
      <MainMenu.DefaultItems.SaveToActiveFile />
      <MainMenu.DefaultItems.Export />
      <MainMenu.DefaultItems.SaveAsImage />
      <MainMenu.DefaultItems.LiveCollaborationTrigger
        isCollaborating={props.isCollaborating}
        onSelect={() => props.setCollabDialogShown(true)}
      />
      <MainMenu.Item
        icon={<span aria-hidden="true">⌕</span>}
        onSelect={props.onSearchClick}
      >
        {t("editor.searchCanvas")}
      </MainMenu.Item>
      <MainMenu.Item
        icon={<span aria-hidden="true">⌘</span>}
        onSelect={props.onCommandPaletteClick}
      >
        {t("editor.commandPalette")}
      </MainMenu.Item>
      <MainMenu.Item
        icon={<span aria-hidden="true">☁</span>}
        onSelect={props.onCloudWorkspaceClick}
      >
        {t("cloudWorkspace.menu")}
      </MainMenu.Item>
      <MainMenu.Item
        icon={<span aria-hidden="true">▸</span>}
        onSelect={props.onPresentationClick}
      >
        {t("presentation.menu")}
      </MainMenu.Item>
      <MainMenu.Item
        icon={<span aria-hidden="true">✦</span>}
        onSelect={props.onAIDiagramClick}
      >
        {t("aiDiagram.open")}
      </MainMenu.Item>

      <MainMenu.DefaultItems.Help />
      <MainMenu.DefaultItems.ClearCanvas />
      {/* <MainMenu.Separator />
      <MainMenu.ItemLink
        icon={PlusPromoIcon}
        href="https://plus.excalidraw.com/plus?utm_source=excalidraw&utm_medium=app&utm_content=hamburger"
        className="ExcalidrawPlus"
      >
        Excalidraw+
      </MainMenu.ItemLink>
      <MainMenu.DefaultItems.Socials /> */}
      <MainMenu.Separator />
      <MainMenu.DefaultItems.ToggleTheme />
      <MainMenu.ItemCustom>
        <LanguageList style={{ width: "100%" }} />
      </MainMenu.ItemCustom>
      <MainMenu.DefaultItems.ChangeCanvasBackground />
    </MainMenu>
  );
});
