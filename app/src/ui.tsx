import type { ReactNode } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { statuses, type Status } from './api';

export const color = { paper: '#F7F5F0', ink: '#25241F', muted: '#645F55', line: '#E0DBD0', accent: '#A34311', white: '#FFFFFF' };
export const ui = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.paper },
  stack: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  title: { fontSize: 32, fontWeight: '800', letterSpacing: -0.6, color: color.ink },
  heading: { fontSize: 20, fontWeight: '700', color: color.ink },
  body: { fontSize: 16, lineHeight: 23, color: color.ink },
  muted: { fontSize: 14, lineHeight: 20, color: color.muted },
  eyebrow: { fontSize: 13, fontWeight: '700', color: color.accent },
  card: { padding: 15, borderRadius: 12, borderWidth: 1, borderColor: color.line, backgroundColor: color.white, gap: 7 },
  field: { gap: 5 },
  input: { minHeight: 48, borderWidth: 1, borderColor: color.line, borderRadius: 10, backgroundColor: color.white, padding: 12, fontSize: 16, color: color.ink },
  error: { color: '#A12D24', fontSize: 14, lineHeight: 20 },
  button: { minHeight: 48, paddingHorizontal: 16, paddingVertical: 12, borderWidth: 1, borderRadius: 10, borderColor: color.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: color.accent },
  secondary: { backgroundColor: color.white, borderColor: color.line },
  disabled: { opacity: .55 },
  buttonText: { fontSize: 15, color: color.white, fontWeight: '700', textAlign: 'center' },
  secondaryText: { color: color.accent },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 5, backgroundColor: '#F8E9D6' },
  badgeText: { color: '#75400E', fontWeight: '700', fontSize: 13 },
});

export function PageView({ children, full = false }: { children: ReactNode; full?: boolean }) {
  return <SafeAreaView style={ui.page} edges={full ? ['top', 'bottom'] : ['bottom']}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={ui.stack}>{children}</ScrollView>
  </SafeAreaView>;
}

export function Button({ label, onPress, secondary, disabled }: {
  label: string; onPress: () => void; secondary?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [ui.button, secondary && ui.secondary, (pressed || disabled) && ui.disabled]}>
    <Text style={[ui.buttonText, secondary && ui.secondaryText]}>{label}</Text>
  </Pressable>;
}

export function Field({ label, error, multiline, ...props }: TextInputProps & { label: string; error?: string }) {
  return <View style={ui.field}>
    <Text style={ui.body}>{label}</Text>
    <TextInput {...props} accessibilityLabel={label} multiline={multiline} placeholderTextColor={color.muted}
      style={[ui.input, multiline && { minHeight: 84, textAlignVertical: 'top' }, error && { borderColor: '#A12D24' }]} />
    {error && <Text style={ui.error}>{error}</Text>}
  </View>;
}

export function Badge({ status }: { status: Status }) {
  const good = status === 'COMPLETED';
  const rejected = status === 'REJECTED';
  return <View style={[ui.badge, good && { backgroundColor: '#E6F1E9' }, rejected && { backgroundColor: '#F9E8E3' }]}>
    <Text style={[ui.badgeText, good && { color: '#285A47' }, rejected && ui.error]}>{statuses[status]}</Text>
  </View>;
}

export function Loading() {
  return <ActivityIndicator color={color.accent} accessibilityLabel="Загрузка" />;
}

export function PrivacyLink() {
  const url = process.env.EXPO_PUBLIC_PRIVACY_URL;
  if (!url?.startsWith('https://')) return null;
  return <Button label="Политика конфиденциальности" secondary onPress={() => {
    void Linking.openURL(url).catch(() => Alert.alert('Не удалось открыть ссылку'));
  }} />;
}
