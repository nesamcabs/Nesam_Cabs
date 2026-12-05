// "Terms & Conditions · Privacy Policy" on the welcome screen: each opens the published text in a popup, before sign-in.
import React, { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './kit/Text';
import { Sheet } from './ui';
import { callPublic } from '../services/backend';
import { colors, fontFamily } from '../theme';
import { AUTH } from './shell/AuthFrame';

const DOCS = [
  { type: 'terms', label: 'Terms & Conditions' },
  { type: 'privacy', label: 'Privacy Policy' },
] as const;
type DocType = (typeof DOCS)[number]['type'];

export function LegalLinks() {
  const [open, setOpen] = useState<DocType | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const latest = useRef<DocType | null>(null);

  const show = async (type: DocType) => {
    latest.current = type;
    setOpen(type);
    setBody(null);
    let text = 'This document could not be loaded. Check your internet and try again.';
    try {
      text = (await callPublic<{ body: string }>('getPublicLegalDocument', { role: 'vendor', type })).body || text;
    } catch {
      // The message above is shown instead.
    }
    if (latest.current === type) setBody(text);
  };

  return (
    <View style={styles.row}>
      {DOCS.map((d, i) => (
        <React.Fragment key={d.type}>
          {i ? <Text style={styles.dot}>·</Text> : null}
          <Pressable onPress={() => void show(d.type)} accessibilityRole="link" hitSlop={8}>
            <Text style={styles.link}>{d.label}</Text>
          </Pressable>
        </React.Fragment>
      ))}
      <Sheet visible={!!open} onClose={() => setOpen(null)} title={DOCS.find((d) => d.type === open)?.label ?? ''} centeredTitle>
        {body === null ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.body}>{body}</Text>}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12 },
  link: { fontFamily, fontSize: 11.5, lineHeight: 18, color: AUTH.muted, textDecorationLine: 'underline' },
  dot: { fontFamily, fontSize: 11.5, color: AUTH.muted },
  body: { fontFamily, fontSize: 12.5, lineHeight: 19, color: AUTH.ink },
});
