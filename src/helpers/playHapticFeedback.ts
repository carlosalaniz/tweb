import type {WidgetAction} from 'widget-sandbox/host/widget-host';

type HapticFeedbackType = Extract<WidgetAction, {kind: 'haptic'}>['haptic'];

/** A mini app's or a widget's haptic feedback, played on the phone's vibration motor (a browser has no other). */
export default function playHapticFeedback(type: HapticFeedbackType, value?: string) {
  if(!navigator.vibrate) {
    return;
  }

  let pattern: number[] | undefined;
  switch(type) {
    case 'impact':
      switch(value) {
        case 'light':
          pattern = [60];
          break;
        case 'medium':
          pattern = [70];
          break;
        case 'heavy':
          pattern = [80];
          break;
        case 'rigid':
          pattern = [50];
          break;
        case 'soft':
          pattern = [55];
          break;
      }
      break;
    case 'notification':
      switch(value) {
        case 'error':
          pattern = [40, 60, 40, 60, 65, 60, 40];
          break;
        case 'success':
          pattern = [50, 60, 65];
          break;
        case 'warning':
          pattern = [65, 60, 40];
          break;
      }
      break;
    case 'selection':
      pattern = [30];
      break;
  }

  if(pattern) {
    navigator.vibrate(pattern);
  }
}
