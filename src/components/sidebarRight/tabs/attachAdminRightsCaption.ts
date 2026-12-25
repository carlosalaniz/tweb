import type {ChatAdministratorRights}
from '@components/sidebarRight/tabs/groupPermissions/sharedPermissions';
import type ListenerSetter from '@helpers/listenerSetter';
import {i18n} from '@lib/langPack';

export default function attachAdminRightsCaption(options: {
  caption: HTMLElement,
  permissions: ChatAdministratorRights,
  canEdit: boolean,
  listenerSetter: ListenerSetter
}) {
  const checkboxField = options.permissions.fields.find(
    (field) => field.flags[0] === 'add_admins'
  )?.checkboxField;
  const update = () => {
    options.caption.replaceChildren(i18n(
      options.canEdit ?
        (checkboxField?.checked ?
          'Channel.Admin.AdminAccess' :
          'Channel.Admin.AdminRestricted') :
        'EditAdminCantEdit'
    ));
  };

  update();
  if(checkboxField) {
    options.listenerSetter.add(checkboxField.input)('change', update);
  }
}
