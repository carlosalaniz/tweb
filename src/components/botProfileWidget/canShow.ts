import type {UserFull} from '@layer';
import {isWidgetSandboxSupported} from '@lib/widgetSandbox/runtime';

// the server gives the page a widget only where it may be shown (its whitelist before Start); a bot the account may not
// see stays a plain profile (tdesktop's PageAllowed), which the caller asks the account. `widgetsEnabled`: the app
// config's answer, once it has come (whenWidgetRenderingEnabled)
export default function canShowBotProfileWidget(userFull: UserFull.userFull, widgetsEnabled: boolean) {
  return widgetsEnabled &&
    !!userFull?.bot_profile_widget &&
    isWidgetSandboxSupported();
}
