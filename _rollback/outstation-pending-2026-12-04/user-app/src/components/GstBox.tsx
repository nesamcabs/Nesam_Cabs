// Taxable value, the CGST / SGST / UTGST / IGST the server worked out, and where the supply is placed. The same block on
// Fare details, Checkout and the Receipt.
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { gstMoney, type GstView } from '../utils/gst';
import { colors, fonts, space } from '../theme';

export function GstBox({ view }: { view: GstView }) {
  const rows: [string, number][] = [
    ['Taxable value', view.taxableAmount],
    ...view.rows.map((r): [string, number] => [`${r.label} (${r.percent}%)`, r.amount]),
    ...(view.rows.length > 1 ? [['Total GST', view.total] as [string, number]] : []),
  ];
  return (
    <View style={styles.box}>
      <Text style={styles.title}>GST details{view.invoiceNumber ? ` · Invoice ${view.invoiceNumber}` : ''}</Text>
      {rows.map(([label, amount]) => (
        <View key={label} style={styles.row}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value}>{gstMoney(amount)}</Text>
        </View>
      ))}
      <Text style={styles.place}>
        {view.placeOfSupply ? `Place of supply: ${view.placeOfSupply}` : 'Place of supply is confirmed before the invoice.'}
        {view.supplierState ? ` · Supplier state: ${view.supplierState}` : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderColor: colors.divider, borderRadius: 12, padding: 12, marginVertical: space.sm },
  title: { fontFamily: fonts.semiBold, fontSize: 13, color: colors.ink, marginBottom: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 3 },
  label: { flex: 1, fontFamily: fonts.regular, fontSize: 12.5, color: colors.text },
  value: { fontFamily: fonts.semiBold, fontSize: 12.5, color: colors.ink },
  place: { fontFamily: fonts.regular, fontSize: 10.5, color: '#9A958C', marginTop: 4 },
});
