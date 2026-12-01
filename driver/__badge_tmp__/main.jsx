import { createRoot } from 'react-dom/client';
import { View, Text } from 'react-native';
import { DriverBadge } from '../src/components/nx/DriverBadge';
const photo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="90"><rect width="80" height="90" fill="#cfd8e6"/><circle cx="40" cy="36" r="17" fill="#8d6e5a"/><path d="M10 90c3-26 57-26 60 0z" fill="#40608f"/></svg>');
const cases = [
  ['Owner driver', { name: 'LOKI', role: 'Single vehicle owner / driver', status: 'Approved', photoUrl: photo }],
  ['Fleet driver, long name, no photo', { name: 'Suresh Kumar Natarajan', role: 'Fleet driver · Sri Murugan Tours and Travels', status: 'Approved' }],
  ['Not approved yet', { name: 'LOKI', role: 'Single vehicle owner / driver', status: 'Pending', photoUrl: photo }],
];
createRoot(document.getElementById('root')).render(
  <View style={{ width: 360, padding: 12, gap: 8 }}>
    {cases.map(([title, p]) => (<View key={title} style={{ gap: 4 }}><Text style={{ fontSize: 11, color: '#788292' }}>{title}</Text><View style={{ padding: 10, backgroundColor: '#fff', borderRadius: 16 }}><DriverBadge {...p} /></View></View>))}
  </View>,
);
