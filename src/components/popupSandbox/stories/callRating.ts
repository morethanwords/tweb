import {defineStories} from '../registry';

defineStories('Calls', [
  {
    id: 'call/rate',
    fixtureOnly: true,
    title: 'Rate a call',
    open: async() => {
      const {default: showRateCallPopup} = await import('@components/popups/rateCall');
      showRateCallPopup({call: {_: 'inputPhoneCall', id: 'sandbox-call', access_hash: 'sandbox-call'}});
    }
  },
  {
    id: 'call/rateVideoLow',
    fixtureOnly: true,
    title: 'Rate a video call — what went wrong',
    open: async() => {
      const {default: showRateCallPopup} = await import('@components/popups/rateCall');
      showRateCallPopup({
        call: {_: 'inputPhoneCall', id: 'sandbox-call', access_hash: 'sandbox-call'},
        isVideo: true,
        rating: 2
      });
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
