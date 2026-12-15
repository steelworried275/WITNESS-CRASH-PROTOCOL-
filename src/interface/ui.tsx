import type { ReactNode } from 'react';
import { Pressable, StatusBar, StyleSheet, Switch, Text, TextInput, View, type TextInputProps } from 'react-native';

/** Mêmes couleurs que l'écran caméra du membre 1, plus un rouge pour l'urgence. */
export const colors = {
  background: '#0B1216', surface: '#131E24', outline: '#2A3A42', text: '#E8F0F1',
  secondary: '#A8B9BC', accent: '#94EBCB', black: '#061612', warning: '#FBC899',
  danger: '#FF8179', dangerDeep: '#3A1414',
};

export const topInset = (StatusBar.currentHeight ?? 24) + 20;

export function Button({ label, onPress, disabled, kind = 'default', big }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: 'default' | 'primary' | 'danger';
  big?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        kind === 'primary' && styles.primary,
        kind === 'danger' && styles.danger,
        big && styles.big,
        (disabled || pressed) && styles.dimmed,
      ]}
    >
      <Text style={[
        styles.buttonText,
        kind !== 'default' && styles.buttonTextOnColor,
        big && styles.bigText,
      ]}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export function Field({ label, hint, ...input }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor="#6F8287"
        style={styles.input}
        accessibilityLabel={label}
        {...input}
      />
      {!!hint && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

export function Toggle({ label, hint, value, onChange }: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.toggle}>
      <View style={styles.toggleText}>
        <Text style={styles.body}>{label}</Text>
        {!!hint && <Text style={styles.hint}>{hint}</Text>}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.outline, true: colors.accent }}
        thumbColor={colors.text}
      />
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingTop: topInset, paddingHorizontal: 20, paddingBottom: 40, gap: 20 },
  header: { gap: 4 },
  brand: { color: colors.text, fontSize: 36, fontWeight: '800', letterSpacing: -1.5 },
  title: { color: colors.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.8 },
  heading: { color: colors.text, fontSize: 20, fontWeight: '700', letterSpacing: -0.4 },
  subtitle: { color: colors.secondary, fontSize: 16, lineHeight: 22 },
  body: { color: colors.text, fontSize: 15, fontWeight: '600' },
  text: { color: colors.text, fontSize: 15, lineHeight: 22 },
  hint: { color: colors.secondary, fontSize: 13, lineHeight: 19 },
  notice: { color: colors.warning, fontSize: 13, lineHeight: 19 },
  card: {
    borderWidth: 1, borderColor: colors.outline, borderRadius: 20,
    backgroundColor: colors.surface, padding: 16, gap: 12, overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: {
    minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10,
    borderColor: colors.outline, borderWidth: 1, borderRadius: 12,
  },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  danger: { backgroundColor: colors.danger, borderColor: colors.danger },
  big: { minHeight: 76, borderRadius: 18 },
  dimmed: { opacity: 0.45 },
  buttonText: { color: colors.text, fontSize: 15, textAlign: 'center', fontWeight: '700' },
  buttonTextOnColor: { color: colors.black },
  bigText: { fontSize: 22, fontWeight: '800' },
  field: { gap: 6 },
  label: { color: colors.secondary, fontSize: 13, fontWeight: '600' },
  input: {
    minHeight: 46, borderWidth: 1, borderColor: colors.outline, borderRadius: 10,
    paddingHorizontal: 12, color: colors.text, fontSize: 16, backgroundColor: colors.background,
  },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  toggleText: { flex: 1, gap: 2 },
  badge: {
    alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5,
    backgroundColor: colors.outline,
  },
  badgeText: { color: colors.text, fontSize: 12, fontWeight: '700' },
});
