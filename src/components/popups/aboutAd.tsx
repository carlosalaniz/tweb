import showFeatureDetailsPopup from '@components/popups/featureDetails';
import createFeatureDetailsIconSticker from '@components/featureDetailsIconSticker';
import {i18n} from '@lib/langPack';
import {useAppConfig} from '@stores/appState';

export default function showAboutAdPopup() {
  // the default is Android's, for a config without the key
  const restrictSponsoredLevel = useAppConfig().channel_restrict_sponsored_level_min ?? 30;
  showFeatureDetailsPopup({
    sticker: {
      element: createFeatureDetailsIconSticker('ads')
    },
    title: i18n('AboutRevenueSharingAds'),
    subtitle: i18n('RevenueSharingAdsAlertSubtitle'),
    subtitleSecondary: true,
    rows: [{
      icon: 'lock',
      title: i18n('RevenueSharingAdsInfo1Title'),
      subtitle: i18n('RevenueSharingAdsInfo1Subtitle')
    }, {
      icon: 'revenue',
      title: i18n('RevenueSharingAdsInfo2Title'),
      subtitle: i18n('RevenueSharingAdsInfo2Subtitle')
    }, {
      icon: 'nochannel',
      title: i18n('RevenueSharingAdsInfo3Title'),
      subtitle: i18n('RevenueSharingAdsInfo3Subtitle', [restrictSponsoredLevel])
    }],
    caption: {
      title: i18n('RevenueSharingAdsInfo4Title'),
      subtitle: i18n('RevenueSharingAdsInfo4Subtitle2', [i18n('RevenueSharingAdsInfo4SubtitleLearnMore1')])
    },
    buttons: [{
      text: i18n('RevenueSharingAdsAlertButton')
    }]
  });
}
