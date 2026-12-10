import { ratingSchema } from './contracts';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api, localDate, message, type Rating, type ReportUpdate } from './api';
import { Badge, Button, color, Field, ui } from './ui';

export function UpdateCard({ entry, onOpen }: { entry: ReportUpdate; onOpen: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityHint="Открывает заявку" onPress={onOpen}
    style={({ pressed }) => [ui.card, styles.update, !entry.readAt && styles.unread, pressed && ui.pressed]}>
    <View style={styles.updateContent}>
      <Text style={ui.eyebrow}>{entry.readAt ? '' : 'Новое · '}№ {entry.defect.id} · {localDate(entry.createdAt)}</Text>
      <Text style={ui.heading}>{entry.defect.address}</Text>
      <Badge status={entry.status} />
      {entry.note ? <Text style={ui.muted}>{entry.note}</Text> : null}
    </View>
    <Text style={styles.chevron} importantForAccessibility="no">›</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  update: { flexDirection: 'row', alignItems: 'center' },
  unread: { backgroundColor: color.cream, borderColor: '#E8CBB8' },
  updateContent: { flex: 1, gap: 7 },
  chevron: { color: color.accent, fontSize: 24 },
});

export function ReportRating({ reportId, token, rating, canRate, onSaved }: {
  reportId: number; token: string; rating: Rating | null; canRate: boolean; onSaved: (value: Rating) => void;
}) {
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!rating && !canRate) return null;

  async function save() {
    setBusy(true);
    setError('');
    try {
      onSaved(await api(ratingSchema, `/reports/${reportId}/rating`, token, 'POST', { score, comment: comment.trim() || undefined }));
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return <View style={ui.card}>
    <Text style={ui.heading}>Оценка работ</Text>
    {rating ? <>
      <Text style={ui.body}>{rating.score} из 5</Text>
      {rating.comment ? <Text style={ui.muted}>{rating.comment}</Text> : null}
    </> : <>
      <Text style={ui.muted}>Оцените итог работ от 1 до 5.</Text>
      <View style={ui.row}>
        {[1, 2, 3, 4, 5].map(value => <Button key={value} label={String(value)} secondary={score !== value}
          disabled={busy} onPress={() => setScore(value)} />)}
      </View>
      <Field label="Комментарий к оценке" value={comment} onChangeText={setComment} maxLength={500} multiline editable={!busy} />
      {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
      <Button label={busy ? 'Сохраняем…' : 'Отправить оценку'} disabled={!score || busy} onPress={() => void save()} />
    </>}
  </View>;
}
