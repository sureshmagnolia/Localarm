import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, Keyboard, Linking, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View, AppState,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';

import { MAP_HTML } from './src/mapHtml';
import { haversine, roadRoute, searchPlaces, formatDistance } from './src/geo';
import { setupNotifications, silence } from './src/alarm';
import { CFG_KEY, STATUS_KEY, getJSON, setJSON, startTracking, stopTracking } from './src/tracker';
import { DEFAULTS, loadSettings, loadPlaces, savePlaces } from './src/settings';
import SettingsScreen from './src/SettingsScreen';

const GREEN = '#0E7C66';
const PRESETS = [200, 500, 1000, 2000, 5000];

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const web = useRef(null);
  const [mapReady, setMapReady] = useState(false);
  const [me, setMe] = useState(null);
  const [target, setTarget] = useState(null);
  const [mode, setMode] = useState('direct');
  const [radiusText, setRadiusText] = useState('1');
  const [unit, setUnit] = useState('km');
  const [active, setActive] = useState(false);
  const [triggered, setTriggered] = useState(false);
  const [status, setStatus] = useState(null);
  const [route, setRoute] = useState(null);
  const [routeInfo, setRouteInfo] = useState(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const fitNext = useRef(true);
  const [settings, setSettings] = useState(DEFAULTS);
  const [places, setPlaces] = useState([]);
  const [showSettings, setShowSettings] = useState(false);

  const radius = Math.max(1, (parseFloat(radiusText) || 0) * (unit === 'km' ? 1000 : 1));

  // ---- restore saved state + notifications ----
  useEffect(() => {
    setupNotifications().catch(() => {});
    loadSettings().then(setSettings);
    loadPlaces().then(setPlaces);
    (async () => {
      const cfg = await getJSON(CFG_KEY);
      if (cfg && cfg.target) {
        setTarget(cfg.target);
        setMode(cfg.mode || 'direct');
        if (cfg.radius >= 1000) { setUnit('km'); setRadiusText(String(cfg.radius / 1000)); }
        else { setUnit('m'); setRadiusText(String(cfg.radius)); }
        setActive(!!cfg.active);
        setTriggered(!!cfg.triggered);
      }
    })();
    const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
      if (resp.actionIdentifier === 'stop') onStop();
    });
    return () => sub.remove();
  }, []);

  // ---- live position for the map when not tracking ----
  useEffect(() => {
    let sub;
    (async () => {
      const { status: p } = await Location.getForegroundPermissionsAsync();
      if (p !== 'granted') {
        const r = await Location.requestForegroundPermissionsAsync();
        if (r.status !== 'granted') return;
      }
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, distanceInterval: 10, timeInterval: 4000 },
        (l) => setMe({ lat: l.coords.latitude, lng: l.coords.longitude }),
      );
    })();
    return () => sub && sub.remove();
  }, []);

  // ---- poll background status while tracking ----
  useEffect(() => {
    if (!active) return;
    const tick = async () => {
      const [st, cfg] = await Promise.all([getJSON(STATUS_KEY), getJSON(CFG_KEY)]);
      if (st) setStatus(st);
      if (cfg) { setTriggered(!!cfg.triggered); if (!cfg.active) setActive(false); }
    };
    tick();
    const id = setInterval(tick, 2000);
    const as = AppState.addEventListener('change', (s) => s === 'active' && tick());
    return () => { clearInterval(id); as.remove(); };
  }, [active]);

  // ---- road route preview / line ----
  const loadRoute = useCallback(async () => {
    if (mode !== 'road' || !me || !target) { setRoute(null); setRouteInfo(null); return; }
    try {
      const r = await roadRoute(me, target, true);
      setRoute(r.coords);
      setRouteInfo({ distance: r.distance, duration: r.duration });
    } catch {
      setRouteInfo({ error: true });
    }
  }, [mode, target, me && Math.round(me.lat * 500), me && Math.round(me.lng * 500)]);

  useEffect(() => { loadRoute(); }, [loadRoute]);
  useEffect(() => {
    if (!active || mode !== 'road') return;
    const id = setInterval(loadRoute, 60000);
    return () => clearInterval(id);
  }, [active, mode, loadRoute]);

  // ---- push state to the map ----
  useEffect(() => {
    if (!mapReady || !web.current) return;
    const s = { me: me || (status && status.me), target, radius, route: mode === 'road' ? route : null, fit: fitNext.current };
    fitNext.current = false;
    web.current.injectJavaScript(`window.update && window.update(${JSON.stringify(s)}); true;`);
  }, [mapReady, me, status, target, radius, route, mode]);

  const pickTarget = (t) => {
    if (active) { Alert.alert('Stop the alarm first', 'You can change the destination after stopping.'); return; }
    fitNext.current = true;
    setTarget(t);
    setResults([]);
    Keyboard.dismiss();
  };

  const onMapMessage = (e) => {
    let m; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === 'ready') setMapReady(true);
    if (m.type === 'tap') pickTarget({ lat: m.lat, lng: m.lng, name: `Pinned point (${m.lat.toFixed(4)}, ${m.lng.toFixed(4)})` });
  };

  const doSearch = async () => {
    if (!query.trim()) return;
    setSearching(true);
    try {
      const r = await searchPlaces(query.trim());
      setResults(r);
      if (!r.length) Alert.alert('No places found', 'Try a different name, or tap the map to drop a pin.');
    } catch {
      Alert.alert('Search failed', 'Check your internet connection, or tap the map to drop a pin.');
    } finally { setSearching(false); }
  };

  async function ensurePermissions() {
    let fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') {
      Alert.alert('Location needed', 'Localarm needs your location to know when you are near.', [
        { text: 'Open settings', onPress: () => Linking.openSettings() }, { text: 'Cancel' }]);
      return false;
    }
    let bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== 'granted') {
      await new Promise((res) => Alert.alert(
        'Allow "all the time"',
        'So the alarm works with the screen off, choose "Allow all the time" on the next screen.',
        [{ text: 'OK', onPress: res }]));
      bg = await Location.requestBackgroundPermissionsAsync();
      if (bg.status !== 'granted') {
        Alert.alert('Background location off', 'Without "Allow all the time" the alarm may not ring when the screen is off.', [
          { text: 'Open settings', onPress: () => Linking.openSettings() }, { text: 'Continue anyway' }]);
      }
    }
    await Notifications.requestPermissionsAsync();
    return true;
  }

  const onStart = async () => {
    if (!target) { Alert.alert('Pick a destination', 'Search for a place or tap the map.'); return; }
    if (!(parseFloat(radiusText) > 0)) { Alert.alert('Set alarm distance', 'Enter how far before the destination to ring.'); return; }
    setBusy(true);
    try {
      if (!(await ensurePermissions())) return;
      await startTracking({ target, radius, mode });
      setStatus(null);
      setTriggered(false);
      setActive(true);
      fitNext.current = true;
    } catch (e) {
      Alert.alert('Could not start', String(e && e.message ? e.message : e));
    } finally { setBusy(false); }
  };

  async function onStop() {
    await stopTracking();
    setActive(false);
    setTriggered(false);
  }

  const snooze = async () => {
    // Silence now and re-arm: ring again once you are closer (half the distance).
    await silence();
    const cfg = await getJSON(CFG_KEY);
    if (cfg) {
      const newR = Math.max(50, Math.round(cfg.radius * (settings.snoozeFactor || 0.5)));
      await setJSON(CFG_KEY, { ...cfg, radius: newR, triggered: false });
      if (newR >= 1000) { setUnit('km'); setRadiusText(String(newR / 1000)); } else { setUnit('m'); setRadiusText(String(newR)); }
    }
    setTriggered(false);
  };

  const isSaved = !!(target && places.some((p) => Math.abs(p.lat - target.lat) < 1e-5 && Math.abs(p.lng - target.lng) < 1e-5));
  const toggleSave = () => {
    if (!target) return;
    let next;
    if (isSaved) next = places.filter((p) => !(Math.abs(p.lat - target.lat) < 1e-5 && Math.abs(p.lng - target.lng) < 1e-5));
    else next = [{ name: target.name.split(',').slice(0, 2).join(',').trim(), lat: target.lat, lng: target.lng }, ...places].slice(0, 30);
    setPlaces(next);
    savePlaces(next);
  };

  const preview = target && me
    ? (mode === 'road' && routeInfo && routeInfo.distance ? routeInfo.distance : haversine(me, target))
    : null;
  const remaining = active && status && status.distance != null ? status.distance : preview;

  return (
    <SafeAreaView style={s.root} edges={['top', 'bottom']}>
      <StatusBar style="dark" />
      {/* Search */}
      <View style={s.searchRow}>
        <TextInput
          style={s.search}
          placeholder="Search destination (e.g. Palakkad bus stand)"
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={doSearch}
          returnKeyType="search"
        />
        <Pressable style={s.searchBtn} onPress={doSearch}>
          {searching ? <ActivityIndicator color="#fff" /> : <Text style={s.searchBtnText}>Go</Text>}
        </Pressable>
        <Pressable style={s.gear} onPress={() => setShowSettings(true)} hitSlop={6}>
          <Text style={s.gearText}>⚙︎</Text>
        </Pressable>
      </View>
      {results.length > 0 && (
        <View style={s.results}>
          <FlatList
            keyboardShouldPersistTaps="handled"
            data={results}
            keyExtractor={(_, i) => String(i)}
            renderItem={({ item }) => (
              <Pressable style={s.resultItem} onPress={() => pickTarget(item)}>
                <Text numberOfLines={2}>{item.name}</Text>
              </Pressable>
            )}
          />
        </View>
      )}

      {places.length > 0 && results.length === 0 && !active && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.savedBar} contentContainerStyle={{ gap: 8, paddingHorizontal: 8 }} keyboardShouldPersistTaps="handled">
          {places.map((p, i) => (
            <Pressable key={i} style={s.savedChip} onPress={() => pickTarget(p)}>
              <Text style={s.savedChipText} numberOfLines={1}>★ {p.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {/* Map */}
      <View style={s.mapWrap}>
        <WebView
          ref={web}
          originWhitelist={['*']}
          source={{ html: MAP_HTML, baseUrl: 'https://localarm.app/' }}
          onMessage={onMapMessage}
          javaScriptEnabled
          domStorageEnabled
          applicationNameForUserAgent="Localarm/1.0 (github.com/sureshmagnolia/localarm)"
          style={{ flex: 1 }}
        />
        <Text style={s.mapHint}>Tap the map to drop a pin</Text>
      </View>

      {/* Controls */}
      <ScrollView style={s.panel} contentContainerStyle={{ paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
        <View style={s.targetRow}>
          <Text style={[s.targetName, { flex: 1 }]} numberOfLines={2}>
            {target ? `📍 ${target.name}` : 'No destination yet'}
          </Text>
          {target && (
            <Pressable onPress={toggleSave} hitSlop={10} style={s.star}>
              <Text style={[s.starText, isSaved && { color: '#E8A400' }]}>{isSaved ? '★' : '☆'}</Text>
            </Pressable>
          )}
        </View>

        <View style={s.bigRow}>
          <View>
            <Text style={s.label}>{active ? 'Remaining' : 'Distance now'}</Text>
            <Text style={s.big}>{formatDistance(remaining)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.label}>Alarm at</Text>
            <Text style={[s.big, { color: GREEN }]}>{formatDistance(radius)}</Text>
          </View>
        </View>
        {active && status && (
          <Text style={s.small}>
            {status.source}{status.accuracy ? ` · GPS ±${Math.round(status.accuracy)} m` : ''}
            {status.error ? `\n${status.error}` : ''}
          </Text>
        )}
        {!active && mode === 'road' && routeInfo && routeInfo.duration && (
          <Text style={s.small}>By road · about {Math.round(routeInfo.duration / 60)} min drive</Text>
        )}
        {!active && mode === 'road' && routeInfo && routeInfo.error && (
          <Text style={s.small}>Couldn't get road route (needs internet).</Text>
        )}

        <Text style={s.label}>Measure distance</Text>
        <View style={s.seg}>
          {[['direct', 'Straight line'], ['road', 'By road']].map(([k, l]) => (
            <Pressable key={k} disabled={active} onPress={() => setMode(k)}
              style={[s.segBtn, mode === k && s.segOn, active && { opacity: 0.6 }]}>
              <Text style={[s.segText, mode === k && s.segTextOn]}>{l}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={s.label}>Ring when this close</Text>
        <View style={s.radiusRow}>
          <TextInput
            style={s.radiusInput}
            keyboardType="decimal-pad"
            value={radiusText}
            editable={!active}
            onChangeText={(t) => setRadiusText(t.replace(/[^0-9.]/g, ''))}
          />
          <View style={[s.seg, { flex: 0, marginTop: 0 }]}>
            {['m', 'km'].map((u) => (
              <Pressable key={u} disabled={active} onPress={() => setUnit(u)} style={[s.segBtn, { paddingHorizontal: 16 }, unit === u && s.segOn]}>
                <Text style={[s.segText, unit === u && s.segTextOn]}>{u}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={s.presets}>
          {PRESETS.map((p) => (
            <Pressable key={p} disabled={active} style={s.chip}
              onPress={() => { if (p >= 1000) { setUnit('km'); setRadiusText(String(p / 1000)); } else { setUnit('m'); setRadiusText(String(p)); } }}>
              <Text style={s.chipText}>{formatDistance(p)}</Text>
            </Pressable>
          ))}
        </View>

        {active ? (
          <Pressable style={[s.mainBtn, { backgroundColor: '#B3261E' }]} onPress={onStop}>
            <Text style={s.mainBtnText}>Stop tracking</Text>
          </Pressable>
        ) : (
          <Pressable style={[s.mainBtn, busy && { opacity: 0.6 }]} onPress={onStart} disabled={busy}>
            <Text style={s.mainBtnText}>{busy ? 'Starting…' : 'Start alarm'}</Text>
          </Pressable>
        )}
        <Text style={s.tip}>
          Tip: ⚙︎ Settings → Battery optimisation → set Localarm to "Unrestricted" so the alarm isn't killed on long trips.
        </Text>
      </ScrollView>

      <SettingsScreen
        visible={showSettings}
        onClose={() => setShowSettings(false)}
        settings={settings}
        setSettings={setSettings}
        places={places}
        setPlaces={setPlaces}
        locked={active}
      />

      {/* Ringing overlay */}
      {triggered && (
        <View style={s.overlay}>
          <Text style={s.overlayTitle}>Wake up!</Text>
          <Text style={s.overlayText}>{target ? target.name : 'Destination'}</Text>
          <Text style={s.overlayDist}>{formatDistance(remaining)} left</Text>
          <Pressable style={s.stopBig} onPress={onStop}><Text style={s.stopBigText}>STOP</Text></Pressable>
          <Pressable style={s.snooze} onPress={snooze}><Text style={s.snoozeText}>{`Remind me again at ${settings.snoozeFactor === 0.25 ? '¼' : '½'} the distance`}</Text></Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  searchRow: { flexDirection: 'row', padding: 8, gap: 8 },
  search: { flex: 1, borderWidth: 1, borderColor: '#ccd', borderRadius: 10, paddingHorizontal: 12, height: 44, fontSize: 15 },
  searchBtn: { backgroundColor: GREEN, borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center' },
  searchBtnText: { color: '#fff', fontWeight: '700' },
  gear: { width: 44, height: 44, borderRadius: 10, borderWidth: 1, borderColor: '#ccd', alignItems: 'center', justifyContent: 'center' },
  gearText: { fontSize: 22, color: '#333' },
  savedBar: { flexGrow: 0, paddingBottom: 8 },
  savedChip: { backgroundColor: '#FFF6DD', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, maxWidth: 220, borderWidth: 1, borderColor: '#F1D58A' },
  savedChipText: { color: '#6B5200', fontWeight: '600' },
  targetRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  star: { paddingHorizontal: 4 },
  starText: { fontSize: 26, color: '#999' },
  results: { position: 'absolute', top: 60, left: 8, right: 8, maxHeight: 260, backgroundColor: '#fff', zIndex: 10, borderRadius: 10, elevation: 8 },
  resultItem: { padding: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#ddd' },
  mapWrap: { flex: 1, minHeight: 220 },
  mapHint: { position: 'absolute', top: 8, alignSelf: 'center', backgroundColor: 'rgba(255,255,255,.85)', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, fontSize: 12, color: '#444' },
  panel: { maxHeight: 380, paddingHorizontal: 14, paddingTop: 8, borderTopWidth: 1, borderColor: '#eee' },
  targetName: { fontSize: 15, fontWeight: '600', color: '#222' },
  bigRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  big: { fontSize: 28, fontWeight: '800', color: '#111' },
  label: { fontSize: 12, color: '#666', marginTop: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  small: { fontSize: 12, color: '#666', marginTop: 2 },
  seg: { flexDirection: 'row', marginTop: 6, borderRadius: 10, backgroundColor: '#eef2f1', padding: 3, flex: 1 },
  segBtn: { flex: 1, paddingVertical: 9, borderRadius: 8, alignItems: 'center' },
  segOn: { backgroundColor: GREEN },
  segText: { fontWeight: '600', color: '#333' },
  segTextOn: { color: '#fff' },
  radiusRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  radiusInput: { flex: 1, borderWidth: 1, borderColor: '#ccd', borderRadius: 10, height: 44, paddingHorizontal: 12, fontSize: 18, fontWeight: '700' },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: { borderWidth: 1, borderColor: GREEN, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 5 },
  chipText: { color: GREEN, fontWeight: '600' },
  mainBtn: { backgroundColor: GREEN, borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginTop: 14 },
  mainBtnText: { color: '#fff', fontSize: 17, fontWeight: '800' },
  tip: { fontSize: 11, color: '#888', marginTop: 8 },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: '#B3261E', alignItems: 'center', justifyContent: 'center', padding: 24, zIndex: 50 },
  overlayTitle: { color: '#fff', fontSize: 44, fontWeight: '900' },
  overlayText: { color: '#fff', fontSize: 16, textAlign: 'center', marginTop: 8 },
  overlayDist: { color: '#fff', fontSize: 30, fontWeight: '800', marginTop: 12 },
  stopBig: { marginTop: 40, backgroundColor: '#fff', width: 180, height: 180, borderRadius: 90, alignItems: 'center', justifyContent: 'center' },
  stopBigText: { color: '#B3261E', fontSize: 36, fontWeight: '900' },
  snooze: { marginTop: 28, padding: 12 },
  snoozeText: { color: '#fff', textDecorationLine: 'underline', fontSize: 15 },
});
