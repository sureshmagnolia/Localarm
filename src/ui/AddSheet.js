// "+" sheet: search a place by name, or jump to entering coordinates.
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import useKeyboardLift from './useKeyboardLift';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { searchPlaces, parseCoords, shortName, formatDistance, haversine } from '../geo';
import { C } from './theme';

export default function AddSheet({ visible, onClose, onPick, onCoordinates, onHere, me }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const input = useRef(null);
  const { lift, keyboardOpen, onContainerLayout, space } = useKeyboardLift();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (visible) { setQ(''); setResults([]); setMsg(''); setTimeout(() => input.current && input.current.focus(), 350); }
  }, [visible]);

  const search = async () => {
    const text = q.trim();
    if (!text) return;
    // Typed or pasted coordinates / map link straight into the search box
    const c = parseCoords(text);
    if (c) { onPick({ lat: c.lat, lng: c.lng }); return; }
    setLoading(true); setMsg('');
    try {
      const r = await searchPlaces(text);
      setResults(r);
      if (!r.length) setMsg('No places found. Try another spelling, or press and hold on the map.');
    } catch {
      setMsg('Search needs internet. You can still enter coordinates or press and hold on the map.');
    } finally { setLoading(false); }
  };

  return (
    <Modal visible={visible} transparent statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={onClose}>
      <View style={s.backdrop} onLayout={onContainerLayout}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
        <View style={[s.sheet, { marginBottom: lift, maxHeight: space ? space - insets.top - 8 : undefined, paddingBottom: (keyboardOpen ? 12 : 24) + (keyboardOpen ? 0 : insets.bottom) }]}>
          <View style={s.grab} />
          <View style={s.headRow}>
            <Text style={s.h}>Add an alarm</Text>
            <Pressable onPress={onClose} hitSlop={10}><Icon name="close" size={24} color={C.sub} /></Pressable>
          </View>

          <View style={s.searchBox}>
            <Icon name="magnify" size={22} color={C.sub} />
            <TextInput
              ref={input}
              style={s.input}
              value={q}
              onChangeText={setQ}
              placeholder="Place name, or paste coordinates"
              returnKeyType="search"
              onSubmitEditing={search}
            />
            {loading ? <ActivityIndicator color={C.green} /> : q ? (
              <Pressable onPress={search} style={s.go}><Icon name="arrow-right" size={20} color="#fff" /></Pressable>
            ) : null}
          </View>

          {results.length > 0 ? (
            <FlatList
              style={{ maxHeight: keyboardOpen ? Math.max(120, space - insets.top - 200) : 300 }}
              keyboardShouldPersistTaps="handled"
              data={results}
              keyExtractor={(_, i) => String(i)}
              renderItem={({ item }) => (
                <Pressable style={({ pressed }) => [s.result, pressed && { backgroundColor: C.bg }]}
                  onPress={() => onPick({ name: shortName(item.name), lat: item.lat, lng: item.lng })}>
                  <View style={s.resIcon}><Icon name="map-marker-outline" size={20} color={C.green} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.resName} numberOfLines={1}>{shortName(item.name)}</Text>
                    <Text style={s.resSub} numberOfLines={1}>{item.name}</Text>
                  </View>
                  {me && <Text style={s.resDist}>{formatDistance(haversine(me, item))}</Text>}
                </Pressable>
              )}
            />
          ) : (
            <>
              {msg ? <Text style={s.msg}>{msg}</Text> : null}
              <View style={s.optRow}>
                <Pressable style={s.opt} onPress={onCoordinates}>
                  <Icon name="crosshairs" size={24} color={C.green} />
                  <Text style={s.optText}>Enter{'\n'}coordinates</Text>
                </Pressable>
                <Pressable style={s.opt} onPress={onHere}>
                  <Icon name="crosshairs-gps" size={24} color={C.green} />
                  <Text style={s.optText}>Where I{'\n'}am now</Text>
                </Pressable>
                <Pressable style={s.opt} onPress={onClose}>
                  <Icon name="gesture-tap-hold" size={24} color={C.green} />
                  <Text style={s.optText}>Hold on{'\n'}the map</Text>
                </Pressable>
              </View>
              <Text style={s.tip}>Tip: press and hold anywhere on the map at any time to drop a new alarm there.</Text>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)' },
  sheet: { backgroundColor: C.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 16, paddingBottom: 28 },
  grab: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, marginVertical: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  h: { fontSize: 20, fontWeight: '900', color: C.ink },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.bg, borderRadius: 14, paddingHorizontal: 12, height: 50 },
  input: { flex: 1, fontSize: 16, color: C.ink },
  go: { width: 34, height: 34, borderRadius: 17, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  resIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.greenSoft, alignItems: 'center', justifyContent: 'center' },
  resName: { fontSize: 15, fontWeight: '700', color: C.ink },
  resSub: { fontSize: 12, color: C.sub },
  resDist: { fontSize: 12, color: C.sub, fontWeight: '700' },
  msg: { color: C.sub, marginTop: 12 },
  optRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  opt: { flex: 1, alignItems: 'center', gap: 6, backgroundColor: C.greenSoft, borderRadius: 16, paddingVertical: 14 },
  optText: { textAlign: 'center', color: C.green, fontWeight: '800', fontSize: 13 },
  tip: { color: C.sub, fontSize: 12, marginTop: 14, textAlign: 'center' },
});
