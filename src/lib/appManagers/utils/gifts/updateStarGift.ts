import {StarGift} from '@layer';
import {BroadcastEvents} from '@lib/rootScope';
import {MyStarGift} from '@appManagers/appGiftsManager';

export function updateStarGift(gift: MyStarGift, update: BroadcastEvents['star_gift_update']) {
  const {unsaved, converted, resalePrice, wearing, addCollectionId, removeCollectionId} = update;

  if(unsaved !== undefined && gift.saved) {
    gift.saved.pFlags.unsaved = unsaved ? true : undefined;
  }
  if(converted !== undefined) {
    gift.isConverted = converted;
  }

  if(resalePrice !== undefined) {
    gift.resellPriceStars = undefined;
    gift.resellPriceTon = undefined;
    gift.resellOnlyTon = false;
    if(resalePrice.length === 0) {
      const raw = gift.raw as StarGift.starGiftUnique;
      raw.pFlags.resale_ton_only = undefined;
      raw.resell_amount = undefined;
    } else {
      for(const price of resalePrice) {
        if(price._ === 'starsAmount') {
          gift.resellPriceStars = price.amount;
        } else if(price._ === 'starsTonAmount') {
          gift.resellPriceTon = price.amount;
          gift.resellOnlyTon = true;
        }
      }

      const raw = gift.raw as StarGift.starGiftUnique;
      raw.pFlags.resale_ton_only = gift.resellOnlyTon ? true : undefined;
      raw.resell_amount = resalePrice;
    }
  }

  if(wearing !== undefined) {
    gift.isWearing = wearing;
  }

  if(addCollectionId !== undefined && gift.saved) {
    const ids = gift.saved.collection_id ?? [];
    if(!ids.includes(addCollectionId)) {
      gift.saved.collection_id = [...ids, addCollectionId];
    }
  }

  if(removeCollectionId !== undefined && gift.saved) {
    const ids = gift.saved.collection_id;
    if(ids) {
      gift.saved.collection_id = ids.filter((id) => id !== removeCollectionId);
      if(!gift.saved.collection_id.length) {
        gift.saved.collection_id = undefined;
      }
    }
  }
}
