import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {copyTmeLink, copyUsername, T_ME} from '@helpers/copyContact';

export default function anchorCopy(options: Partial<{
  mePath: string,
  username: string,
  onClick: (copy: () => void) => void
}> = {}) {
  const anchor = document.createElement('a');
  anchor.classList.add('anchor-copy');
  // * a t.me link or an @username reads left to right in any language
  anchor.dir = 'ltr';

  let copy: () => void;
  const {mePath, username} = options;
  if(mePath) {
    anchor.href = anchor.innerText = T_ME + mePath;
    copy = () => copyTmeLink(mePath);
  }

  if(username) {
    anchor.href = T_ME + username;
    anchor.innerText = '@' + username;
    copy = () => copyUsername(username);
  }

  attachClickEvent(anchor, (e) => {
    cancelEvent(e);
    if(options.onClick) options.onClick(copy);
    else copy();
  });

  return anchor;
}
