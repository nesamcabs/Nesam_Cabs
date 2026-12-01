import { View, Text } from 'react-native';
export function Avatar({ name, size }) { return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#FFF0F3', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#CF0035', fontWeight: '700', fontSize: 17 }}>{name.slice(0, 2)}</Text></View>; }
