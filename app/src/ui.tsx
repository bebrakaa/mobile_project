import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DOCS_BASE } from '../config';
import { statuses, type Status } from './api';

export const color = {
  paper: '#F7F5F0', ink: '#25241F', muted: '#645F55', line: '#E0DBD0',
  accent: '#A34311', darkAccent: '#773014', tint: '#F6E7DA', cream: '#FFF3E9', white: '#FFFFFF',
};
export const ui = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.paper },
  stack: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 28, gap: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  title: { fontSize: 32, fontWeight: '800', letterSpacing: -0.9, color: color.ink },
  heading: { fontSize: 20, fontWeight: '700', letterSpacing: -0.25, color: color.ink },
  body: { fontSize: 16, lineHeight: 23, color: color.ink },
  muted: { fontSize: 14, lineHeight: 20, color: color.muted },
  eyebrow: { fontSize: 13, fontWeight: '700', color: color.accent },
  card: { padding: 16, borderRadius: 18, borderWidth: 1, borderColor: color.line, backgroundColor: color.white, gap: 10 },
  hero: { padding: 20, borderRadius: 22, backgroundColor: color.darkAccent, gap: 12 },
  onHero: { color: color.cream },
  field: { gap: 7, flexShrink: 1 },
  input: { minHeight: 50, borderWidth: 1, borderColor: color.line, borderRadius: 12, backgroundColor: '#FCFAF7', paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: color.ink },
  error: { color: '#A12D24', fontSize: 14, lineHeight: 20 },
  button: { minHeight: 48, paddingHorizontal: 16, paddingVertical: 12, borderWidth: 1, borderRadius: 13, borderColor: color.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: color.accent, flexShrink: 1 },
  secondary: { backgroundColor: color.white, borderColor: color.line },
  disabled: { opacity: .55 },
  pressed: { opacity: .76 },
  buttonText: { fontSize: 15, color: color.white, fontWeight: '700', textAlign: 'center' },
  secondaryText: { color: color.accent },
  badge: { alignSelf: 'flex-start', flexShrink: 1, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, backgroundColor: '#F8E9D6' },
  badgeText: { color: '#75400E', fontWeight: '700', fontSize: 13 },
});

export function PageView({ children, full = false, aboveTabs = false, refreshing = false, onRefresh }: {
  children: ReactNode; full?: boolean; aboveTabs?: boolean; refreshing?: boolean; onRefresh?: () => void;
}) {
  return <SafeAreaView style={ui.page} edges={full ? ['top', 'bottom'] : aboveTabs ? [] : ['bottom']}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={ui.stack}
      refreshControl={onRefresh && <RefreshControl refreshing={refreshing} onRefresh={onRefresh}
        colors={[color.accent]} tintColor={color.accent} />}>{children}</ScrollView>
  </SafeAreaView>;
}

export function Button({ label, onPress, secondary, disabled, light, style }: {
  label: string; onPress: () => void; secondary?: boolean; disabled?: boolean; light?: boolean; style?: ViewStyle;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [ui.button, secondary && ui.secondary,
      light && { backgroundColor: color.cream, borderColor: color.cream }, style, pressed && ui.pressed, disabled && ui.disabled]}>
    <Text style={[ui.buttonText, (secondary || light) && ui.secondaryText]}>{label}</Text>
  </Pressable>;
}

export function Field({ label, error, multiline, style, onFocus, onBlur, ...props }: TextInputProps & { label: string; error?: string }) {
  const [focused, setFocused] = useState(false);
  return <View style={ui.field}>
    <Text style={[ui.body, { fontWeight: '600' }]}>{label}</Text>
    <TextInput {...props} accessibilityLabel={label} multiline={multiline} placeholderTextColor={color.muted}
      onFocus={event => { setFocused(true); onFocus?.(event); }}
      onBlur={event => { setFocused(false); onBlur?.(event); }}
      style={[ui.input, multiline && { minHeight: 84, textAlignVertical: 'top' }, style,
        focused && { borderColor: color.accent }, error && { borderColor: '#A12D24' }]} />
    {error && <Text style={ui.error}>{error}</Text>}
  </View>;
}

export function Choice({ label, selected, disabled, onPress }: {
  label: string; selected: boolean; disabled?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [
      ui.secondary,
      { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 12, minHeight: 48, borderWidth: 1, flexShrink: 1, justifyContent: 'center' },
      selected && { borderColor: color.accent, backgroundColor: color.tint },
      pressed && ui.pressed, disabled && ui.disabled,
    ]}>
    <Text style={{ color: selected ? color.accent : color.ink, fontWeight: selected ? '700' : '500', fontSize: 14 }}>{label}</Text>
  </Pressable>;
}

export function Disclosure({ label, summary, children }: { label: string; summary?: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return <View style={ui.card}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
      onPress={() => setExpanded(value => !value)}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }, pressed && ui.pressed]}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={ui.heading}>{label}</Text>
        {!!summary && <Text style={ui.muted}>{summary}</Text>}
      </View>
      <Text style={ui.eyebrow} importantForAccessibility="no">{expanded ? '−' : '+'}</Text>
    </Pressable>
    {expanded && children}
  </View>;
}

export function RecordLink({ title, subtitle, onPress }: { title: string; subtitle: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress}
    style={({ pressed }) => [ui.card, { flexDirection: 'row', alignItems: 'center' }, pressed && ui.pressed]}>
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={ui.heading}>{title}</Text>
      <Text style={ui.muted}>{subtitle}</Text>
    </View>
    <Text style={ui.eyebrow} importantForAccessibility="no">›</Text>
  </Pressable>;
}

export function Badge({ status }: { status: Status }) {
  const palette: Record<Status, [string, string]> = {
    PENDING: ['#F8E9D6', '#75400E'], ACCEPTED: ['#E8EFF8', '#264772'],
    INSPECTED: ['#EFF0DF', '#545E21'],
    ASSIGNED: ['#F3E6F0', '#6F365E'],
    IN_PROGRESS: ['#E6F1F5', '#174F64'], REVIEW: ['#EEE8F6', '#50346E'],
    COMPLETED: ['#E6F1E9', '#285A47'], REJECTED: ['#F9E8E3', '#A12D24'],
  };
  const [backgroundColor, textColor] = palette[status];
  return <View style={[ui.badge, { backgroundColor }]}>
    <Text style={[ui.badgeText, { color: textColor }]}>{statuses[status]}</Text>
  </View>;
}

export function Loading() {
  return <ActivityIndicator color={color.accent} accessibilityLabel="Загрузка" />;
}

export function PrivacyLink() {
  const url = process.env.EXPO_PUBLIC_PRIVACY_URL || `${DOCS_BASE}/privacy/`;
  if (!url?.startsWith('https://')) return null;
  return <Button label="Политика конфиденциальности" secondary onPress={() => {
    void Linking.openURL(url).catch(() => Alert.alert('Не удалось открыть ссылку'));
  }} />;
}
