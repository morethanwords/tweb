import {GeoPoint} from '@layer';
import confirmationPopup from '@components/confirmationPopup';
import makeGoogleMapsUrl from '@helpers/makeGoogleMapsUrl';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';

export function askOpenGoogleMaps() {
  return confirmationPopup({
    descriptionLangKey: 'Popup.OpenInGoogleMaps',
    button: {
      langKey: 'Open'
    }
  }).then(() => true, () => false);
}

export default async function confirmOpenGoogleMaps(geo: GeoPoint.geoPoint) {
  if(await askOpenGoogleMaps()) safeWindowOpen(makeGoogleMapsUrl(geo));
}
