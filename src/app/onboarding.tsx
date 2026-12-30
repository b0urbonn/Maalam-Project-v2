import Ionicons from '@expo/vector-icons/Ionicons';
import { Asset } from 'expo-asset';
import React, { useEffect, useState } from 'react';
import {
  Image,
  type ImageSourcePropType,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppPicker } from '@/components/AppPicker';
import { Button } from '@/components/Button';
import { ONBOARDING_IMAGES } from '@/generated/onboardingImages';
import {
  openAccessibilitySettings,
  supportsScreenshots,
} from '@/monitor/native';
import { useMonitorService } from '@/monitor/useMonitorService';
import { useSettings } from '@/settings/SettingsContext';
import type { MonitoredApp } from '@/settings/storage';
import { useTheme } from '@/theme';

/** Intro slides. Edit, add or remove entries to change the onboarding. */
const SLIDES: { image: number; title: string; body: string }[] = [
  {
    image: ONBOARDING_IMAGES[0],
    title: 'Welcome to Maalam',
    body: 'Get a warning when a video looks AI-generated or sounds like a scam, right on your phone.',
  },
  {
    image: ONBOARDING_IMAGES[1],
    title: 'Detect deepfakes',
    body: 'Pick a video, photo, voice clip or message. Maalam checks it for signs of AI generation and scams. Results can be wrong, so treat them as warnings.',
  },
  {
    image: ONBOARDING_IMAGES[2],
    title: 'Private by design',
    body: 'The detector runs on this phone and your scans are saved only here. Checking a link opens its page online.',
  },
];

// Every platform gets "choose apps to protect" and "turn on protection"
// steps; on web they double as a preview of the monitor feature.
const EXTRA_STEPS = 2;

export default function OnboardingScreen() {
  const theme = useTheme();
  const { settings, update } = useSettings();
  const [step, setStep] = useState(0);
  const [cachedSlideImages, setCachedSlideImages] = useState<Record<number, ImageSourcePropType>>({});
  const [picked, setPicked] = useState<MonitoredApp[]>(settings.monitoredApps);
  const { enabled: serviceOn, connected } = useMonitorService();

  // Fetch later illustrations while the first slide is on screen. The original
  // require() remains the fallback if preloading fails or the cache is cleared.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let cancelled = false;

    SLIDES.slice(1).forEach((slide, offset) => {
      const index = offset + 1;
      const asset = Asset.fromModule(slide.image);
      if (asset.uri.startsWith('file:///android_res/')) return;

      void asset.downloadAsync()
        .then(() => {
          if (!cancelled && asset.localUri) {
            setCachedSlideImages((previous) => previous[index]
              ? previous
              : { ...previous, [index]: { uri: asset.localUri! } });
          }
        })
        .catch((error) => {
          console.warn(`Unable to preload onboarding image "${slide.title}":`, error);
        });
    });

    return () => { cancelled = true; };
  }, []);

  const isAppsStep = step === SLIDES.length;
  const isProtectionStep = step === SLIDES.length + 1;

  const finish = () => {
    update('monitoredApps', picked);
    // Flipping this flag makes the root layout switch to the main app.
    update('onboarded', true);
  };

  const next = () => setStep(step + 1);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={isAppsStep ? styles.pickerContent : styles.content}>
          {isAppsStep ? (
            <>
              <Text style={[styles.title, { color: theme.text }]}>
                Choose apps to protect
              </Text>
              <Text style={[styles.body, { color: theme.textSecondary }]}>
                Maalam watches these apps in the background and warns you when it spots a deepfake, AI-generated or harmful content.
              </Text>
              <AppPicker selected={picked} onChange={setPicked} />
            </>
          ) : isProtectionStep ? (
            <>
              <Ionicons
                name={serviceOn ? 'shield-checkmark' : 'shield-half-outline'}
                size={88}
                color={serviceOn ? theme.success : theme.tint}
              />
              <Text style={[styles.title, { color: theme.text }]}>
                Turn on protection
              </Text>
              <Text style={[styles.body, { color: theme.textSecondary }]}>
                Maalam uses an Accessibility service to see which protected app is open and capture its screen when it changes.
                {supportsScreenshots()
                  ? ' It only analyses the apps you picked.'
                  : ' Image scanning needs Android 11 or later; on this device Maalam checks visible text instead.'}
              </Text>
              <Button
                label={serviceOn ? connected ? 'Accessibility is on' : 'Accessibility enabled · reconnect' : 'Open Accessibility settings'}
                icon={serviceOn ? 'checkmark-circle-outline' : 'settings-outline'}
                disabled={serviceOn && connected}
                onPress={openAccessibilitySettings}
              />
            </>
          ) : (
            <>
              <Image
                source={cachedSlideImages[step] ?? SLIDES[step].image}
                style={styles.slideImage}
                resizeMode="contain"
                fadeDuration={0}
                accessibilityLabel={SLIDES[step].title}
              />
              <Text style={[styles.title, { color: theme.text }]}>
                {SLIDES[step].title}
              </Text>
              <Text style={[styles.body, { color: theme.textSecondary }]}>
                {SLIDES[step].body}
              </Text>
            </>
          )}
        </View>

        <View style={styles.dots}>
          {Array.from({ length: SLIDES.length + EXTRA_STEPS }).map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                { backgroundColor: i === step ? theme.tint : theme.border },
              ]}
            />
          ))}
        </View>

        <View style={styles.footer}>
          {isAppsStep ? (
            <>
              <Button label="Skip for now" variant="secondary" onPress={next} />
              <Button label="Next" disabled={picked.length === 0} onPress={next} />
            </>
          ) : isProtectionStep ? (
            <>
              <Button label="Later" variant="secondary" onPress={finish} />
              <Button label="Get started" onPress={finish} />
            </>
          ) : (
            <>
              <Button label={step > 0 ? 'Back' : 'Skip'} variant="secondary" onPress={() => setStep(step > 0 ? step - 1 : SLIDES.length)} />
              <Button
                label="Next"
                onPress={next}
              />
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 16,
  },
  pickerContent: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 32,
    gap: 12,
  },
  slideImage: { width: '100%', maxWidth: 320, height: 200 },
  title: { fontSize: 26, fontWeight: '700', textAlign: 'center' },
  body: { fontSize: 16, textAlign: 'center', lineHeight: 22 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: 16 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
});
