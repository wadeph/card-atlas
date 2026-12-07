import React, { createContext, useContext, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text as RNText, TextInput, View, type TextProps, type TextInputProps } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

const light = {
  background: '#F2F5F1', card: '#FFFFFF', soft: '#E7EFE9', line: '#DEE7E0',
  text: '#142B26', muted: '#4F665E', accent: '#19674F', onAccent: '#FFFFFF',
  hero: '#143E35', heroText: '#F3FFF5', heroMuted: '#B5D7C5',
  lime: '#CEF480', amber: '#7A4A19', amberBg: '#FDF0DB', danger: '#AB3D35', dangerBg: '#F9E7E4',
};
const dark = {
  background: '#10211D', card: '#192F29', soft: '#243C35', line: '#355047',
  text: '#F0F7F2', muted: '#B4C8BE', accent: '#9BEBB5', onAccent: '#122D23',
  hero: '#204C40', heroText: '#F2FFF4', heroMuted: '#CAE5D6',
  lime: '#C6EF86', amber: '#F7CF91', amberBg: '#48351F', danger: '#FFB4A9', dangerBg: '#4C2D29',
};

export type Lang = 'en' | 'zh';
type Design = { c: typeof light; lang: Lang; t: (en: string, zh: string) => string };
const Context = createContext<Design>({ c: light, lang: 'en', t: en => en });
export function DesignProvider({ children, language, night }: { children: ReactNode; language: Lang; night: boolean }) {
  return <Context.Provider value={{ c: night ? dark : light, lang: language, t: (en, zh) => language === 'en' ? en : zh }}>{children}</Context.Provider>;
}
export const useDesign = () => useContext(Context);
export type IconName = React.ComponentProps<typeof Ionicons>['name'];
export function Icon({ name, color, size = 20 }: { name: IconName; color?: string; size?: number }) {
  const { c } = useDesign();
  return <Ionicons name={name} color={color ?? c.accent} size={size} accessible={false} />;
}

export function Text({ kind = 'body', style, ...props }: TextProps & { kind?: 'title' | 'heading' | 'body' | 'small' | 'muted' }) {
  const { c } = useDesign();
  return <RNText {...props} style={[type[kind], { color: kind === 'muted' ? c.muted : c.text }, style]} />;
}

export function Panel({ children, tint = false }: { children: ReactNode; tint?: boolean }) {
  const { c } = useDesign();
  return <View style={[styles.panel, { backgroundColor: tint ? c.soft : c.card, borderColor: c.line }]}>{children}</View>;
}

export function Button({ label, icon, onPress, variant = 'secondary', disabled = false }: {
  label: string; icon?: IconName; onPress: () => void; variant?: 'solid' | 'secondary' | 'ghost' | 'danger' | 'lime'; disabled?: boolean;
}) {
  const { c } = useDesign();
  const background = { solid: c.accent, secondary: c.soft, ghost: 'transparent', danger: c.dangerBg, lime: c.lime }[variant];
  const foreground = { solid: c.onAccent, secondary: c.accent, ghost: c.accent, danger: c.danger, lime: '#173729' }[variant];
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, { backgroundColor: background, opacity: disabled ? 0.45 : pressed ? 0.74 : 1 }]}>
    {icon && <Icon name={icon} color={foreground} size={18} />}
    <Text kind="small" style={{ color: foreground, flexShrink: 1, textAlign: 'center' }}>{label}</Text>
  </Pressable>;
}

export function IconButton({ icon, label, onPress, selected = false }: { icon: IconName; label: string; onPress: () => void; selected?: boolean }) {
  const { c } = useDesign();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} style={({ pressed }) => [
    styles.iconButton, { backgroundColor: c.soft, opacity: pressed ? 0.65 : 1 },
  ]} onPress={onPress}><Icon name={icon} /></Pressable>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { c } = useDesign();
  return <View style={{ gap: 5 }}>
    <Text kind="small">{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor={c.muted} {...props}
      style={[styles.input, props.multiline && { minHeight: 82, textAlignVertical: 'top' },
        { color: c.text, backgroundColor: c.background, borderColor: c.line }, props.style]} />
  </View>;
}

export function Chip({ label, selected = false, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  const { c } = useDesign();
  const style = [styles.chip, { backgroundColor: selected ? c.accent : c.soft }];
  const content = <Text kind="small" style={{ color: selected ? c.onAccent : c.muted }}>{label}</Text>;
  return onPress
    ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }} style={style}>{content}</Pressable>
    : <View style={style}>{content}</View>;
}

export function Empty({ icon, title, message }: { icon: IconName; title: string; message: string }) {
  const { c } = useDesign();
  return <View style={styles.empty}><View style={[styles.iconButton, { backgroundColor: c.soft }]}><Icon name={icon} /></View>
    <Text kind="heading" style={{ textAlign: 'center' }}>{title}</Text>
    <Text kind="muted" style={{ textAlign: 'center' }}>{message}</Text>
  </View>;
}
export const row = { flexDirection: 'row', alignItems: 'center', gap: 10 } as const;
export const wrap = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;
export const split = { ...row, justifyContent: 'space-between' } as const;

const type = StyleSheet.create({
  title: { fontSize: 35, lineHeight: 41, fontWeight: '800', letterSpacing: -1.3 },
  heading: { fontSize: 19, lineHeight: 25, fontWeight: '700', letterSpacing: -0.35 },
  body: { fontSize: 15, lineHeight: 21, fontWeight: '500' },
  small: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  muted: { fontSize: 14, lineHeight: 21 },
});

const styles = StyleSheet.create({
  panel: { padding: 16, borderRadius: 20, borderWidth: 1, gap: 12 },
  button: { minHeight: 46, borderRadius: 13, paddingHorizontal: 13, paddingVertical: 9, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 7 },
  iconButton: { width: 46, minHeight: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, minHeight: 47 },
  chip: { paddingHorizontal: 12, minHeight: 38, justifyContent: 'center', borderRadius: 20 },
  empty: { alignItems: 'center', gap: 9, paddingHorizontal: 18, paddingVertical: 22 },
});
