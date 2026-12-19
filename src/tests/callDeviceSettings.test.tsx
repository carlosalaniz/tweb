// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createSignal, JSX} from 'solid-js';
import {render} from 'solid-js/web';

const mocks = vi.hoisted(() => {
  class IntersectionObserverMock {
    public observe() {}
    public unobserve() {}
    public disconnect() {}
    public takeRecords(): IntersectionObserverEntry[] { return []; }
  }

  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  vi.stubGlobal('CSS', {supports: () => true});
  vi.stubGlobal('Worker', class Worker {
    public addEventListener() {}
    public removeEventListener() {}
    public postMessage() {}
    public terminate() {}
  });
  return {
    acquireStream: vi.fn(),
    changeCallDevice: vi.fn(),
    showOutputDevicePopup: vi.fn(),
    toastNew: vi.fn()
  };
});

vi.mock('@lib/calls/helpers/getAudioConstraints', () => ({
  default: (deviceId?: string) => ({deviceId})
}));

vi.mock('@lib/calls/helpers/acquireStream', () => ({
  default: mocks.acquireStream
}));

vi.mock('@lib/calls/applyDeviceToActiveCall', () => ({
  changeCallDevice: mocks.changeCallDevice
}));

vi.mock('@components/rtmp/outputDevicePopup', () => ({
  default: mocks.showOutputDevicePopup
}));

vi.mock('@components/toast', () => ({
  toastNew: mocks.toastNew
}));

vi.mock('@components/section', () => ({
  default: (props: {children: any}) => <section>{props.children}</section>
}));

vi.mock('@components/rowTsx', () => {
  const Row = (props: {
    children: JSX.Element,
    clickable?: boolean | (() => void),
    role?: JSX.HTMLAttributes<HTMLDivElement>['role'],
    tabIndex?: number
  }) => (
    <div
      class="row"
      role={props.role}
      tabIndex={props.tabIndex}
      onClick={() => typeof(props.clickable) === 'function' && props.clickable()}
    >
      {props.children}
    </div>
  );
  Row.Icon = (props: {icon: Icon}) => <i data-icon={props.icon} />;
  Row.Title = (props: {children: JSX.Element, titleRight?: JSX.Element}) => (
    <span>
      {props.children}
      <span data-title-right>{props.titleRight}</span>
    </span>
  );
  return {default: Row};
});

vi.mock('@lib/langPack', () => ({
  i18n: (key: string) => key
}));

vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({
  default: (value: string) => value
}));

vi.mock('@stores/appSettings', async() => {
  const {createStore} = await import('solid-js/store');
  const [appSettings, setAppSettings] = createStore({
    callDevices: {
      cameraId: '',
      microphoneId: '',
      speakerId: ''
    }
  });

  return {
    useAppSettings: () => [appSettings, setAppSettings] as const,
    setAppSettingsSilent: (
      key: 'callDevices',
      settingOrValue: 'cameraId' | 'microphoneId' | 'speakerId' | {
        cameraId: string,
        microphoneId: string,
        speakerId: string
      },
      value?: string
    ) => {
      if(typeof(settingOrValue) === 'object') {
        setAppSettings(key, settingOrValue);
      } else {
        setAppSettings(key, settingOrValue, value);
      }
    }
  };
});

import {
  CallDeviceRow,
  useCallDeviceSettings
} from '@components/call/callDeviceSettings';
import CallCameraSection from '@components/call/cameraSection';
import MicrophoneLevelMeter from '@components/call/microphoneLevelMeter';
import {setAppSettingsSilent} from '@stores/appSettings';

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

function mediaDevice(kind: MediaDeviceKind, deviceId: string, label: string): MediaDeviceInfo {
  return {kind, deviceId, label, groupId: '', toJSON: () => ({})};
}

describe('shared call device settings', () => {
  let devices: MediaDeviceInfo[];
  let deviceChangeListener: () => void;
  let addEventListener: ReturnType<typeof vi.fn>;
  let removeEventListener: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    devices = [
      mediaDevice('audiooutput', 'speaker-a', 'Speaker A'),
      mediaDevice('audiooutput', 'speaker-b', 'Speaker B'),
      mediaDevice('audioinput', 'microphone-a', 'Microphone A'),
      mediaDevice('videoinput', 'camera-a', 'Camera A')
    ];
    addEventListener = vi.fn((name: string, listener: () => void) => {
      if(name === 'devicechange') deviceChangeListener = listener;
    });
    removeEventListener = vi.fn();
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: {
        addEventListener,
        enumerateDevices: vi.fn(() => Promise.resolve(devices)),
        removeEventListener
      }
    });
    setAppSettingsSilent('callDevices', {
      cameraId: 'camera-a',
      microphoneId: 'microphone-a',
      speakerId: 'speaker-a'
    });
    mocks.changeCallDevice.mockImplementation(async(kind: 'speaker' | 'microphone' | 'camera', id: string) => {
      setAppSettingsSilent(
        'callDevices',
        kind === 'speaker' ? 'speakerId' : kind === 'microphone' ? 'microphoneId' : 'cameraId',
        id
      );
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('shares reactive ids, labels and one devicechange lifecycle across rows', async() => {
    let settings!: ReturnType<typeof useCallDeviceSettings>;
    const host = document.createElement('div');
    const dispose = render(() => {
      settings = useCallDeviceSettings();
      return (
        <>
          <CallDeviceRow
            settings={settings}
            kind="speaker"
            titleLangKey="CallSettings.OutputDevice"
          />
          <CallDeviceRow
            settings={settings}
            kind="microphone"
            titleLangKey="CallSettings.InputDevice"
          />
          <CallDeviceRow
            settings={settings}
            kind="camera"
          />
          <output data-device-id>{settings.deviceId('speaker')}</output>
        </>
      );
    }, host);
    await flushPromises();

    expect(host.textContent).toContain('Speaker A');
    expect(host.textContent).toContain('Camera A');
    expect(host.textContent).toContain('CallSettings.OutputDevice');
    expect(host.textContent).toContain('CallSettings.InputDevice');
    expect(addEventListener).toHaveBeenCalledWith('devicechange', expect.any(Function));
    expect(addEventListener).toHaveBeenCalledTimes(1);

    expect(host.querySelector('.row')?.getAttribute('role')).toBe('button');
    settings.pick('speaker');
    const pickerOptions = mocks.showOutputDevicePopup.mock.calls[0][0];
    expect(pickerOptions.currentId).toBe('speaker-a');

    pickerOptions.onPick('speaker-b');
    await flushPromises();
    expect(host.querySelector('[data-device-id]')?.textContent).toBe('speaker-b');
    expect(host.textContent).toContain('Speaker B');

    devices = [
      mediaDevice('audiooutput', 'speaker-b', 'Renamed Speaker'),
      mediaDevice('videoinput', 'camera-a', 'Renamed Camera')
    ];
    deviceChangeListener();
    await flushPromises();
    expect(host.textContent).toContain('Renamed Speaker');
    expect(host.textContent).toContain('Renamed Camera');

    dispose();
    expect(removeEventListener).toHaveBeenCalledWith('devicechange', deviceChangeListener);
  });

  it('routes picker failures and stale ids through the shared transaction', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('microphone swap failed');
    mocks.changeCallDevice.mockRejectedValueOnce(error).mockResolvedValueOnce(true);

    let settings!: ReturnType<typeof useCallDeviceSettings>;
    const host = document.createElement('div');
    const dispose = render(() => {
      settings = useCallDeviceSettings();
      return (
        <CallDeviceRow
          settings={settings}
          kind="microphone"
        />
      );
    }, host);
    await flushPromises();

    settings.pick('microphone');
    const pickerOptions = mocks.showOutputDevicePopup.mock.calls[0][0];
    pickerOptions.onPick('microphone-b');
    await flushPromises();
    expect(mocks.toastNew).toHaveBeenCalledWith({
      langPackKey: 'ConferenceCall.Media.MicrophoneError'
    });

    pickerOptions.onStaleCurrentId();
    await flushPromises();
    expect(mocks.changeCallDevice).toHaveBeenLastCalledWith('microphone', '');
    dispose();
  });
});

describe('conference UI lifecycle', () => {
  function stubMediaDevices() {
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: {
        addEventListener: vi.fn(),
        enumerateDevices: vi.fn().mockResolvedValue([]),
        removeEventListener: vi.fn()
      }
    });
  }

  function TestCameraSection() {
    return <CallCameraSection settings={useCallDeviceSettings()} />;
  }

  beforeEach(() => {
    setAppSettingsSilent('callDevices', {
      cameraId: '',
      microphoneId: '',
      speakerId: ''
    });
  });

  afterEach(() => {
    mocks.acquireStream.mockReset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('shows the camera picked after one that failed in the preview made anew for it', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const stream = {getVideoTracks: (): MediaStreamTrack[] => []} as unknown as MediaStream;
    mocks.acquireStream
    .mockReturnValueOnce({promise: Promise.reject(new Error('no camera')), dispose: vi.fn()})
    .mockReturnValueOnce({promise: Promise.resolve(stream), dispose: vi.fn()});
    stubMediaDevices();

    const [camera, setCamera] = createSignal('camera-a');
    const settings: any = {
      deviceId: (kind: string) => kind === 'camera' ? camera() : '',
      label: () => 'Camera',
      pick: vi.fn()
    };
    const host = document.createElement('div');
    const dispose = render(() => <CallCameraSection settings={settings} />, host);
    await flushPromises();
    expect(host.querySelector('video')).toBeNull();

    setCamera('camera-b');
    await flushPromises();
    expect(host.querySelector<HTMLVideoElement>('video')?.srcObject).toBe(stream);
    dispose();
  });

  it('closes every microphone AudioContext on device change and unmount', async() => {
    const contexts: Array<{close: ReturnType<typeof vi.fn>}> = [];
    class AudioContextMock {
      public close = vi.fn().mockResolvedValue(undefined);

      constructor() {
        contexts.push(this);
      }

      public createMediaStreamSource() {
        return {connect: vi.fn(), disconnect: vi.fn()};
      }

      public createAnalyser() {
        return {
          disconnect: vi.fn(),
          fftSize: 0,
          frequencyBinCount: 1,
          getByteFrequencyData: vi.fn(),
          smoothingTimeConstant: 0
        };
      }
    }

    vi.stubGlobal('AudioContext', AudioContextMock);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const disposals = [vi.fn(), vi.fn()];
    mocks.acquireStream
    .mockReturnValueOnce({promise: Promise.resolve({}), dispose: disposals[0]})
    .mockReturnValueOnce({promise: Promise.resolve({}), dispose: disposals[1]});

    const host = document.createElement('div');
    const [deviceId, setDeviceId] = createSignal('mic-a');
    const dispose = render(() => <MicrophoneLevelMeter deviceId={deviceId()} />, host);
    await flushPromises();

    expect(contexts).toHaveLength(1);
    setDeviceId('mic-b');
    await flushPromises();

    expect(disposals[0]).toHaveBeenCalledTimes(1);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
    expect(contexts).toHaveLength(2);

    dispose();
    expect(disposals[1]).toHaveBeenCalledTimes(1);
    expect(contexts[1].close).toHaveBeenCalledTimes(1);
  });

  it('disposes an in-flight camera preview on unmount', () => {
    const disposeAcquisition = vi.fn();
    mocks.acquireStream.mockReturnValue({
      promise: new Promise(() => {}),
      dispose: disposeAcquisition
    });
    stubMediaDevices();

    const host = document.createElement('div');
    const dispose = render(() => <TestCameraSection />, host);
    expect(mocks.acquireStream).toHaveBeenCalledTimes(1);

    dispose();
    expect(disposeAcquisition).toHaveBeenCalledTimes(1);
  });

  it('shows a localized live camera error without exposing the browser message', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const disposeAcquisition = vi.fn();
    mocks.acquireStream.mockReturnValue({
      promise: Promise.reject(new Error('raw camera permission text')),
      dispose: disposeAcquisition
    });
    stubMediaDevices();

    const host = document.createElement('div');
    const dispose = render(() => <TestCameraSection />, host);
    await flushPromises();

    const status = host.querySelector('.speakers-and-camera-preview-error') as HTMLElement;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
    expect(status.textContent).toBe('CallSettings.CameraUnavailable');
    expect(status.textContent).not.toContain('raw camera permission text');
    expect(host.textContent).toContain('CallSettings.Camera');
    expect(host.querySelector('.speakers-and-camera-preview')).toBeNull();

    dispose();
    expect(disposeAcquisition).toHaveBeenCalledTimes(1);
  });

  it('shows a localized live error without exposing a raw browser message', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.acquireStream.mockReturnValue({
      promise: Promise.reject(new Error('raw browser permission text')),
      dispose: vi.fn()
    });

    const host = document.createElement('div');
    const dispose = render(() => <MicrophoneLevelMeter />, host);
    await flushPromises();

    const status = host.querySelector('[role="status"]') as HTMLElement;
    expect(status.textContent).toBe('CallSettings.MicrophoneUnavailable');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).not.toContain('raw browser permission text');
    expect(host.querySelector('.microphone-level-meter')?.hasAttribute('title')).toBe(false);
    dispose();
  });
});
