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
        'Your settings (theme, protected apps and detector options) are saved locally.',
        'This data stays on your device until you clear your scans, use "Reset all data", or uninstall the app.',
      ],
    },
    {
      heading: 'Protected-app monitoring',
      body: [
        'If you choose apps to protect, an Accessibility service watches them while they are on screen and captures screenshots and visible text when the screen changes, so the AI can check them for deepfakes, AI-generated and harmful content.',
        'The detection models run on your phone. Maalam does not send these screenshots or screen text anywhere.',
        'While you share your screen for a live scan, Maalam can also hear the sound of the video and turn it into text. This happens on your phone. The sound is never saved. Only the last 30 seconds of text are used.',
        'Captured frames are analysed and deleted right away. Only when something is flagged are the screenshot, small frame previews, screen text and transcript kept, in the app\'s private storage, as part of the detection record. You can delete individual detections or wipe them with "Reset all data".',
      ],
    },
    {
      heading: 'When the internet is used',
      body: [
        'If you ask Maalam to check a link, it opens that public page to read its text and preview media. The website can see your IP address, as with any visit.',
        'If you choose to download the speech model, it comes once from Hugging Face, which can see your IP address. Nothing of yours is sent with the request.',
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
        'Your scans belong to you and are stored only on your device. Data that is deleted or lost cannot be recovered by us.',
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
