export interface LegalSection {
  heading: string;
  body: string[];
}

export interface LegalDoc {
  title: string;
  effective: string;
  sections: LegalSection[];
}

const EFFECTIVE = 'December 30, 2026';

export const PRIVACY_POLICY: LegalDoc = {
  title: 'Privacy Policy',
  effective: EFFECTIVE,
  sections: [
    {
      heading: 'Overview',
      body: [
        'This app is built to keep your data on your device. It has no accounts and no servers of its own, and it does not include analytics, ads or tracking.',
      ],
    },
    {
      heading: 'Data stored on your device',
      body: [
        'The text you scan and the AI verdicts are saved in a local database on your phone. Images and voice clips you attach are stored in the app\'s private storage.',
        'Your settings (nickname, theme, protected apps and detector options) are saved locally.',
        'This data stays on your device until you clear your scans, use "Reset all data", or uninstall the app.',
      ],
    },
    {
      heading: 'Protected-app monitoring',
      body: [
        'If you choose apps to protect, an Accessibility service watches them while they are on screen and captures screenshots and visible text when the screen changes, so the AI can check them for deepfakes, AI-generated and harmful content.',
        'The detection models run on your phone. Maalam does not send these screenshots or screen text anywhere.',
        'Captured frames are analysed and deleted right away. Only when something is flagged is the screenshot kept, in the app\'s private storage, as part of the detection record. You can delete individual detections or wipe them with "Reset all data".',
      ],
    },
    {
      heading: 'When the internet is used',
      body: [
        'If you ask Maalam to check a link, it opens that public page to read its text and preview media. The website can see your IP address, as with any visit.',
        'Speech in audio and video scans is turned into text by the speech recognizer on your phone. If your phone has no on-device recognizer, Android may use its default speech service, which can process the audio online under that provider\'s own privacy policy.',
      ],
    },
    {
      heading: 'Backups',
      body: [
        '"Back up data" creates a file with your nickname, theme and detector setting. Scans, detections, images and recordings are not included. You choose where the file goes.',
      ],
    },
    {
      heading: 'Your choices',
      body: [
        'You can clear your scans at any time, reset all data from Settings, or uninstall the app to remove everything it stored.',
      ],
    },
    {
      heading: 'Children',
      body: ['This app is not directed at children under 13.'],
    },
    {
      heading: 'Changes',
      body: [
        'This policy may be updated. The effective date above shows when it last changed.',
      ],
    },
  ],
};

export const TERMS: LegalDoc = {
  title: 'Terms & Conditions',
  effective: EFFECTIVE,
  sections: [
    {
      heading: 'Acceptance',
      body: ['By using this app you agree to these terms. If you do not agree, do not use the app.'],
    },
    {
      heading: 'The app',
      body: [
        'Maalam is an AI-powered detector for deepfakes and harmful content. Its detection models are built into the app and run on your phone.',
      ],
    },
    {
      heading: 'AI responses',
      body: [
        'AI verdicts can be wrong, incomplete or inappropriate. A "likely authentic" result does not prove an image is real, and a "harmful" flag is an assessment, not a fact. They are not professional medical, legal, financial or other advice. Check important information yourself before relying on it.',
      ],
    },
    {
      heading: 'Your responsibilities',
      body: [
        'Use the app lawfully and do not use it to create harmful or illegal content.',
      ],
    },
    {
      heading: 'Third-party services',
      body: [
        'Websites you ask Maalam to check and your phone\'s speech service are run by others under their own terms. We are not responsible for their availability or behaviour.',
      ],
    },
    {
      heading: 'Device resources',
      body: [
        'Live checking uses extra battery and memory while it is on. Opening links to check uses your internet data.',
      ],
    },
    {
      heading: 'Your content',
      body: [
        'Your scans belong to you and are stored only on your device. You are responsible for keeping backups. Data that is deleted or lost cannot be recovered by us.',
      ],
    },
    {
      heading: 'Disclaimer',
      body: [
        'The app is provided "as is", without warranties of any kind. To the extent permitted by law, we are not liable for any damages arising from your use of the app or its AI responses.',
      ],
    },
    {
      heading: 'Changes',
      body: [
        'These terms may be updated. The effective date above shows when they last changed. If you keep using the app, you accept the updated terms.',
      ],
    },
  ],
};
