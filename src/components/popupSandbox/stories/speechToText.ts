
import {defineStories} from '../registry';

defineStories('Transcription', [
  {
    id: 'speechToText/privacy',
    title: 'Transcription — Private by Design (Learn More)',
    open: async() => {
      const {default: showSpeechPrivacySheet} = await import('@components/popups/speechPrivacy');
      showSpeechPrivacySheet();
    }
  }
]);

// This boundary keeps a privacy-sheet edit from reaching the app root after the dev sandbox has opened.
if(import.meta.hot) import.meta.hot.accept();
