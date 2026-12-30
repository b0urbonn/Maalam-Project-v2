import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import {
  cancelSpeechModelDownload,
  deleteSpeechModel,
  downloadSpeechModel,
  MODEL_SIZE_LABEL,
  useSpeechModel,
} from '@/speech/model';
import { supportsAppMonitor } from '@/monitor/native';
import { useTheme } from '@/theme';
import { typography } from '@/typography';
import { confirmAction, showMessage } from '@/utils/confirm';

/** Downloads or removes the offline speech model. */
export function SpeechModelCard({ canRemove = false }: { canRemove?: boolean }) {
  const theme = useTheme();
  const { status, progress, error } = useSpeechModel();
  const secondary = [typography.caption, { color: theme.textSecondary }];
  const percent = Math.floor(progress * 100);

  const remove = () =>
    confirmAction('Remove speech model?', `This frees ${MODEL_SIZE_LABEL}. Maalam will stop transcribing until you download it again.`, 'Remove', async () => {
      await deleteSpeechModel().catch((e) =>
        showMessage('Could not remove', e instanceof Error ? e.message : 'Please try again.')
      );
    });

  return (
    <View style={styles.wrap}>
      <Text style={[typography.label, { color: theme.text }]}>
        {status === 'ready' ? 'Speech model ready' : 'Transcribe Filipino and English'}
      </Text>
      <Text style={secondary}>
        {status === 'ready'
          ? 'Speech is turned into text on this phone, without internet.'
          : `Download the speech model once (${MODEL_SIZE_LABEL}, use Wi-Fi). After that it works without internet.`}
      </Text>
      {status === 'downloading' && (
        <>
          <View
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: percent }}
            style={[styles.track, { backgroundColor: theme.border }]}
          >
            <View style={[styles.fill, { backgroundColor: theme.tint, width: `${percent}%` }]} />
          </View>
          <Text style={secondary}>{percent}% downloaded. Keep Maalam open.</Text>
          <Button label="Cancel download" variant="secondary" onPress={() => void cancelSpeechModelDownload()} />
        </>
      )}
      {status === 'checking' && <Text style={secondary}>Checking the file.</Text>}
      {!!error && <Text style={[typography.caption, { color: theme.danger }]}>{error}</Text>}
      {status === 'missing' && (
        <Button
          label="Download speech model"
          icon="download-outline"
          variant="secondary"
          onPress={() => (supportsAppMonitor ? void downloadSpeechModel() : undefined)}
        />
      )}
      {status === 'ready' && canRemove && (
        <Button label="Remove speech model" icon="trash-outline" variant="destructiveSecondary" onPress={remove} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
});
