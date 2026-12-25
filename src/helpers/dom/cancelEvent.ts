/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

export default function cancelEvent(event?: Event) {
  event ||= window.event;
  if(event) {
    // 'input' event will have cancelable=false, but we still need to preventDefault
    const ev = (event as Event & {originalEvent?: Event}).originalEvent || event;

    try {
      if(ev.stopPropagation) ev.stopPropagation();
      if(ev.preventDefault) ev.preventDefault();
      ev.returnValue = false;
      ev.cancelBubble = true;
    } catch(err) {}
  }

  return false;
}
