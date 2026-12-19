// Bottom sheet for creating / editing one alarm: name, coordinates, distance, mode.
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { formatDistance, parseCoords, reverseName, validLat, validLng } from './geo';
import Sheet from './ui/Sheet';

const GREEN = '#0E7C66';
const PRESETS = [200, 500, 1000, 2000, 5000, 10000];

const toText = (m) => (m >= 1000 ? { v: String(+(m / 1000).toFixed(2)), u: 'km' } : { v: String(Math.round(m)), u: 'm' });

export default function AlarmEditor({ visible, initial, me, onSave, onDelete, onCancel, onDraftChange }) {
  const [name, setName] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [rv, setRv] = useState('1');
  const [ru, setRu] = useState('km');
  const [mode, setMode] = useState('direct');
  const [looking, setLooking] = useState(false);
  const nameTouched = useRef(false);
  const lookupFor = useRef('');
  const scroller = useRef(null);
  const fieldY = useRef({});
  // Bring the tapped field into view once the keyboard has opened.
  const reveal = (key) => setTimeout(() => {
    const y = fieldY.current[key];
    if (scroller.current && y != null) scroller.current.scrollTo({ y: Math.max(0, y - 10), animated: true });
  }, 350);

  const isNew = !initial || !initial.id;

  // Load the alarm (or draft point) when the sheet opens.
  useEffect(() => {
    if (!visible) return;
    const a = initial || {};
    setName(a.name || '');
    setLat(a.lat != null ? a.lat.toFixed(6) : '');
    setLng(a.lng != null ? a.lng.toFixed(6) : '');
    const t = toText(a.radius || 1000);
    setRv(t.v); setRu(t.u);
    setMode(a.mode || 'direct');
    nameTouched.current = !!a.name;
    lookupFor.current = '';
    if (a.lat != null && !a.name) lookupName(a.lat, a.lng, true);
  }, [visible, initial]);

  const latN = parseFloat(lat);
  const lngN = parseFloat(lng);
  const coordsOk = validLat(latN) && validLng(lngN) && lat !== '' && lng !== '';
  const radius = Math.max(1, (parseFloat(rv) || 0) * (ru === 'km' ? 1000 : 1));

  // Show the point + circle on the map while editing.
  useEffect(() => {
    if (!visible || !onDraftChange) return;
    onDraftChange(coordsOk ? { lat: latN, lng: lngN, radius } : null);
  }, [visible, lat, lng, rv, ru]);

  async function lookupName(la, ln, onlyIfEmpty) {
    const key = `${la.toFixed(5)},${ln.toFixed(5)}`;
    lookupFor.current = key;
    setLooking(true);
    const n = await reverseName(la, ln);
    setLooking(false);
    if (lookupFor.current !== key) return; // coordinates changed meanwhile
    if (n && (!onlyIfEmpty || !nameTouched.current)) setName(n);
    else if (!n && !onlyIfEmpty) Alert.alert('No place name found', 'Type a name of your own.');
  }

  // Paste "10.78, 76.65" or a Google Maps link into either box.
  const onCoordText = (which, t) => {
    const both = parseCoords(t);
    if (both && /[,\s@=]/.test(t.trim())) {
      setLat(both.lat.toFixed(6)); setLng(both.lng.toFixed(6));
      if (!nameTouched.current) lookupName(both.lat, both.lng, true);
      return;
    }
    const clean = t.replace(/[^0-9.\-]/g, '');
    which === 'lat' ? setLat(clean) : setLng(clean);
  };

  const useMyLocation = () => {
    if (!me) { Alert.alert('Location not ready', 'Waiting for GPS. Try again in a moment.'); return; }
    setLat(me.lat.toFixed(6)); setLng(me.lng.toFixed(6));
    if (!nameTouched.current) lookupName(me.lat, me.lng, true);
  };

  const save = () => {
    if (!coordsOk) { Alert.alert('Check coordinates', 'Latitude must be between -90 and 90, longitude between -180 and 180.'); return; }
    if (!(parseFloat(rv) > 0)) { Alert.alert('Set alarm distance', 'How far before the place should it ring?'); return; }
    const finalName = name.trim() || `Place ${latN.toFixed(4)}, ${lngN.toFixed(4)}`;
    onSave({
      id: initial && initial.id,
      name: finalName,
      lat: latN,
      lng: lngN,
      radius,
      mode,
      createdAt: (initial && initial.createdAt) || Date.now(),
    });
  };

  const del = () => {
    Alert.alert('Delete alarm?', name || 'This alarm', [
      { text: 'Cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => onDelete(initial.id) },
    ]);
  };

  return (
    <Sheet visible={visible} onClose={onCancel} maxFraction={0.82}>
          <View style={s.grab} />
          <ScrollView ref={scroller} style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
            <Text style={s.h}>{isNew ? 'New alarm' : 'Edit alarm'}</Text>

            <Text style={s.label} onLayout={(e) => { fieldY.current.name = e.nativeEvent.layout.y; }}>Name</Text>
            <View style={s.row}>
              <TextInput
                style={[s.input, { flex: 1 }]}
                value={name}
                placeholder={looking ? 'Finding place name…' : 'e.g. Chittur bus stand'}
                onChangeText={(t) => { nameTouched.current = true; setName(t); }}
                onFocus={() => reveal('name')}
              />
              <Pressable style={s.smallBtn} disabled={!coordsOk || looking} onPress={() => lookupName(latN, lngN, false)}>
                {looking ? <ActivityIndicator color={GREEN} /> : <Text style={s.smallBtnText}>Place{'\n'}name</Text>}
              </Pressable>
            </View>

            <Text style={s.label} onLayout={(e) => { fieldY.current.coords = e.nativeEvent.layout.y; }}>Coordinates</Text>
            <View style={s.row}>
              <TextInput style={[s.input, { flex: 1 }]} value={lat} placeholder="Latitude" keyboardType="numbers-and-punctuation"
                onChangeText={(t) => onCoordText('lat', t)} onFocus={() => reveal('coords')} />
              <TextInput style={[s.input, { flex: 1 }]} value={lng} placeholder="Longitude" keyboardType="numbers-and-punctuation"
                onChangeText={(t) => onCoordText('lng', t)} onFocus={() => reveal('coords')} />
            </View>
            <View style={[s.row, { justifyContent: 'space-between', marginTop: 6 }]}>
              <Text style={s.hint}>Tip: paste "10.69, 76.72" or a Google Maps link</Text>
              <Pressable onPress={useMyLocation} hitSlop={8}><Text style={s.link}>Use my location</Text></Pressable>
            </View>

            <Text style={s.label} onLayout={(e) => { fieldY.current.radius = e.nativeEvent.layout.y; }}>Ring when this close</Text>
            <View style={s.row}>
              <TextInput style={[s.input, { flex: 1, fontSize: 18, fontWeight: '700' }]} keyboardType="decimal-pad"
                value={rv} onChangeText={(t) => setRv(t.replace(/[^0-9.]/g, ''))} onFocus={() => reveal('radius')} />
              <View style={s.seg}>
                {['m', 'km'].map((u) => (
                  <Pressable key={u} onPress={() => setRu(u)} style={[s.segBtn, { paddingHorizontal: 16 }, ru === u && s.segOn]}>
                    <Text style={[s.segText, ru === u && s.segTextOn]}>{u}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            <View style={s.chips}>
              {PRESETS.map((p) => (
                <Pressable key={p} style={[s.chip, radius === p && s.chipOn]} onPress={() => { const t = toText(p); setRv(t.v); setRu(t.u); }}>
                  <Text style={[s.chipText, radius === p && { color: '#fff' }]}>{formatDistance(p)}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={s.label}>Measure distance</Text>
            <View style={s.seg}>
              {[['direct', 'Straight line'], ['road', 'By road']].map(([k, l]) => (
                <Pressable key={k} onPress={() => setMode(k)} style={[s.segBtn, { flex: 1 }, mode === k && s.segOn]}>
                  <Text style={[s.segText, mode === k && s.segTextOn]}>{l}</Text>
                </Pressable>
              ))}
            </View>
            {mode === 'road' && <Text style={s.hint}>By road needs mobile data; it falls back to an estimate without it.</Text>}

            <View style={[s.row, { marginTop: 18 }]}>
              {!isNew && (
                <Pressable style={[s.btn, s.btnDanger]} onPress={del}><Text style={[s.btnText, { color: '#B3261E' }]}>Delete</Text></Pressable>
              )}
              <Pressable style={[s.btn, s.btnGhost]} onPress={onCancel}><Text style={[s.btnText, { color: '#333' }]}>Cancel</Text></Pressable>
              <Pressable style={[s.btn, { flex: 1.4 }]} onPress={save}><Text style={s.btnText}>Save</Text></Pressable>
            </View>
          </ScrollView>
    </Sheet>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.25)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingHorizontal: 16, paddingBottom: 24 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#ccc', marginVertical: 8 },
  h: { fontSize: 20, fontWeight: '800', marginBottom: 4 },
  label: { fontSize: 12, color: '#666', marginTop: 12, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { borderWidth: 1, borderColor: '#ccd', borderRadius: 10, height: 46, paddingHorizontal: 12, fontSize: 15 },
  smallBtn: { borderWidth: 1, borderColor: GREEN, borderRadius: 10, height: 46, paddingHorizontal: 10, justifyContent: 'center' },
  smallBtnText: { color: GREEN, fontSize: 11, fontWeight: '700', textAlign: 'center' },
  hint: { fontSize: 11, color: '#888', marginTop: 4, flexShrink: 1 },
  link: { color: GREEN, fontWeight: '700', fontSize: 13 },
  seg: { flexDirection: 'row', borderRadius: 10, backgroundColor: '#eef2f1', padding: 3 },
  segBtn: { paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  segOn: { backgroundColor: GREEN },
  segText: { fontWeight: '600', color: '#333' },
  segTextOn: { color: '#fff' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: { borderWidth: 1, borderColor: GREEN, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 5 },
  chipOn: { backgroundColor: GREEN },
  chipText: { color: GREEN, fontWeight: '600' },
  btn: { flex: 1, backgroundColor: GREEN, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  btnGhost: { backgroundColor: '#eef2f1' },
  btnDanger: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#B3261E' },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
});
