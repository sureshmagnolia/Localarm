import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, AppState, FlatList, Keyboard, Linking, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';

import { MAP_HTML } from './src/mapHtml';
import { haversine, roadRoute, searchPlaces, formatDistance, shortName } from './src/geo';
import { setupNotifications } from './src/alarm';
import { DEFAULTS, loadSettings } from './src/settings';
import {
  STATUS_KEY, getJSON, loadAlarms, loadSelection, saveSelection, loadTrip,
  upsertAlarm, deleteAlarm, newId, migrate,
} from './src/store';
import { startTrip, advance, stopAll, snoozeCurrent, updateQueue } from './src/tracker';
import SettingsScreen from './src/SettingsScreen';
import AlarmEditor from './src/AlarmEditor';

const GREEN = '#0E7C66';
const AMBER = '#E8A400';
const RED = '#B3261E';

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

  const [alarms, setAlarms] = useState([]);
  const [selection, setSelection] = useState([]); // ticked ids, in queue order
  const [trip, setTrip] = useState({ active: false, queue: [] });
  const [status, setStatus] = useState(null);

  const [editing, setEditing] = useState(null); // alarm or draft point; null = closed
  const [draft, setDraft] = useState(null);
  const [settings, setSettings] = useState(DEFAULTS);
  const [showSettings, setShowSettings] = useState(false);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [route, setRoute] = useState(null);
  const fitNext = useRef('all');

  const byId = useMemo(() => Object.fromEntries(alarms.map((a) => [a.id, a])), [alarms]);
  const active = !!trip.active && trip.queue.length > 0;
  const current = active ? byId[trip.queue[0]] : null;
  const nextAlarm = active ? byId[trip.queue[1]] : null;

  // ---------- load + sync ----------
  const refresh = useCallback(async () => {
    const [a, sel, t, st] = await Promise.all([loadAlarms(), loadSelection(), loadTrip(), getJSON(STATUS_KEY)]);
    setAlarms(a);
    setSelection(sel.filter((id) => a.some((x) => x.id === id)));
    setTrip(t);
    setStatus(st);
  }, []);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    (async () => {
      await setupNotifications().catch(() => {});
      await migrate().catch(() => {});
      setSettings(await loadSettings());
      await refresh();
    })();
    const sub = Notifications.addNotificationResponseReceivedListener(async (resp) => {
      if (resp.actionIdentifier === 'stop') await advance();
      if (resp.actionIdentifier === 'stopall') await stopAll();
      refreshRef.current();
    });
    return () => sub.remove();
  }, []);

  // live position for the map / distances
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

  // poll the background task while a trip runs
  useEffect(() => {
    if (!active) return;
    const tick = async () => {
      const [t, st] = await Promise.all([loadTrip(), getJSON(STATUS_KEY)]);
      setTrip(t);
      setStatus(st);
    };
    const id = setInterval(tick, 2000);
    const as = AppState.addEventListener('change', (s) => s === 'active' && refreshRef.current());
    return () => { clearInterval(id); as.remove(); };
  }, [active]);

  // ---------- road route line (current alarm, or first ticked one) ----------
  const routeTarget = active ? current : byId[selection[0]];
  const loadRoute = useCallback(async () => {
    if (!routeTarget || routeTarget.mode !== 'road' || !me) { setRoute(null); return; }
    try {
      const r = await roadRoute(me, routeTarget, true);
      setRoute(r.coords);
    } catch { setRoute(null); }
  }, [routeTarget && routeTarget.id, routeTarget && routeTarget.mode, routeTarget && routeTarget.lat,
      me && Math.round(me.lat * 300), me && Math.round(me.lng * 300)]);
  useEffect(() => { loadRoute(); }, [loadRoute]);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(loadRoute, 60000);
    return () => clearInterval(id);
  }, [active, loadRoute]);

  // ---------- push state to the map ----------
  useEffect(() => {
    if (!mapReady || !web.current) return;
    const order = active ? trip.queue : selection;
    const mapAlarms = alarms.map((a) => {
      const i = order.indexOf(a.id);
      let state = 'idle';
      if (i === 0 && active) state = 'current';
      else if (i >= 0) state = 'queued';
      return {
        id: a.id, lat: a.lat, lng: a.lng, name: a.name, state, order: i >= 0 ? i + 1 : '',
        radius: i === 0 && active && trip.radiusOverride ? trip.radiusOverride : a.radius,
      };
    });
    const payload = {
      me: me || (status && status.me),
      alarms: mapAlarms,
      route: route,
      draft: editing ? draft : null,
      fit: fitNext.current,
    };
    fitNext.current = null;
    web.current.injectJavaScript(`window.update && window.update(${JSON.stringify(payload)}); true;`);
  }, [mapReady, me, status, alarms, selection, trip, route, draft, editing]);

  // ---------- actions ----------
  const openEditor = (a) => {
    setEditing(a);
    setDraft(a && a.lat != null ? { lat: a.lat, lng: a.lng, radius: a.radius || 1000 } : null);
    if (a && a.lat != null) fitNext.current = { lat: a.lat, lng: a.lng };
  };

  const onMapMessage = (e) => {
    let m; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === 'ready') { setMapReady(true); fitNext.current = 'all'; }
    if (m.type === 'longpress') openEditor({ lat: m.lat, lng: m.lng, radius: 1000, mode: 'direct' });
    if (m.type === 'marker' && byId[m.id]) openEditor(byId[m.id]);
  };

  const onSaveAlarm = async (a) => {
    const isNew = !a.id;
    const alarm = { ...a, id: a.id || newId() };
    const list = await upsertAlarm(alarm);
    setAlarms(list);
    if (isNew && !active) {
      // New alarms are ticked automatically (added to the end of the queue).
      const sel = [...selection, alarm.id];
      setSelection(sel);
      saveSelection(sel);
    }
    setEditing(null);
    setDraft(null);
  };

  const onDeleteAlarm = async (id) => {
    const { list, sel } = await deleteAlarm(id);
    setAlarms(list);
    setSelection(sel);
    if (active && trip.queue.includes(id)) {
      await updateQueue(trip.queue.filter((x) => x !== id));
      setTrip(await loadTrip());
    }
    setEditing(null);
    setDraft(null);
  };

  const toggleSelect = (id) => {
    const sel = selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id];
    setSelection(sel);
    saveSelection(sel);
  };

  const moveInSelection = (id, dir) => {
    const i = selection.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= selection.length) return;
    const sel = [...selection];
    [sel[i], sel[j]] = [sel[j], sel[i]];
    setSelection(sel);
    saveSelection(sel);
  };

  const moveInQueue = async (id, dir) => {
    const q = [...trip.queue];
    const i = q.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= q.length) return;
    if (j === 0 || i === 0) {
      const ok = await new Promise((res) => Alert.alert(
        'Change the current alarm?',
        `${(byId[j === 0 ? id : q[j]] || {}).name || 'This alarm'} will become the one being watched now.`,
        [{ text: 'Cancel', onPress: () => res(false) }, { text: 'Change', onPress: () => res(true) }]));
      if (!ok) return;
    }
    [q[i], q[j]] = [q[j], q[i]];
    await updateQueue(q);
    setTrip(await loadTrip());
  };

  const removeFromQueue = async (id) => {
    await updateQueue(trip.queue.filter((x) => x !== id));
    setTrip(await loadTrip());
  };

  const addToQueue = async (id) => {
    await updateQueue([...trip.queue, id]);
    setTrip(await loadTrip());
  };

  async function ensurePermissions() {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') {
      Alert.alert('Location needed', 'Localarm needs your location to know when you are near.', [
        { text: 'Open settings', onPress: () => Linking.openSettings() }, { text: 'Cancel' }]);
      return false;
    }
    let bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== 'granted') {
      await new Promise((res) => Alert.alert(
        'Location while the screen is off',
        'Localarm uses your location in the background, even when the app is closed or the screen is off, ' +
        'only to ring when you get near your alarm places. Your location is not stored or shared, except that ' +
        '"By road" alarms send it to the free OSRM routing service to get the road distance.\n\nOn the next screen choose "Allow all the time".',
        [{ text: 'Continue', onPress: res }]));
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
    if (!selection.length) {
      Alert.alert('Select alarms', 'Tick one or more alarms in the list. The numbers show the order they ring.');
      return;
    }
    setBusy(true);
    try {
      if (!(await ensurePermissions())) return;
      await startTrip(selection);
      fitNext.current = 'all';
      await refresh();
    } catch (e) {
      Alert.alert('Could not start', String(e && e.message ? e.message : e));
    } finally { setBusy(false); }
  };

  const onStopAll = async () => { await stopAll(); await refresh(); };
  const onNext = async () => { await advance(); await refresh(); };
  const onSnooze = async () => { await snoozeCurrent(settings.snoozeFactor || 0.5); await refresh(); };

  const doSearch = async () => {
    if (!query.trim()) return;
    setSearching(true);
    try {
      const r = await searchPlaces(query.trim());
      setResults(r);
      if (!r.length) Alert.alert('No places found', 'Try another name, or press and hold on the map.');
    } catch {
      Alert.alert('Search failed', 'Check your internet connection, or press and hold on the map.');
    } finally { setSearching(false); }
  };

  const pickResult = (r) => {
    setResults([]);
    Keyboard.dismiss();
    openEditor({ name: shortName(r.name), lat: r.lat, lng: r.lng, radius: 1000, mode: 'direct' });
  };

  // ---------- derived ----------
  const remaining = active && status && status.alarmId === trip.queue[0]
    ? status.distance
    : current && me ? haversine(me, current) : null;
  const curRadius = current ? trip.radiusOverride || current.radius : null;
  const ringing = active && trip.triggered;

  const sortedIdle = useMemo(() => {
    const sel = selection.map((id) => byId[id]).filter(Boolean);
    const rest = alarms.filter((a) => !selection.includes(a.id));
    return [...sel, ...rest];
  }, [alarms, selection, byId]);

  const describe = (a) =>
    `${formatDistance(a.radius)} before · ${a.mode === 'road' ? 'by road' : 'straight line'}` +
    (me ? ` · ${formatDistance(haversine(me, a))} away` : '');

  // ---------- UI ----------
  return (
    <SafeAreaView style={s.root} edges={['top', 'bottom']}>
      <StatusBar style="dark" />
      <View style={s.searchRow}>
        <TextInput
          style={s.search}
          placeholder="Search a place to add an alarm"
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
              <Pressable style={s.resultItem} onPress={() => pickResult(item)}>
                <Text numberOfLines={2}>{item.name}</Text>
              </Pressable>
            )}
            ListFooterComponent={
              <Pressable style={[s.resultItem, { alignItems: 'center' }]} onPress={() => setResults([])}>
                <Text style={{ color: '#888' }}>Close</Text>
              </Pressable>
            }
          />
        </View>
      )}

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
        <Text style={s.mapHint}>Press and hold the map to add a place</Text>
      </View>

      <ScrollView style={s.panel} contentContainerStyle={{ paddingBottom: 10 }} keyboardShouldPersistTaps="handled">
        {active ? (
          <>
            <View style={s.nowCard}>
              <Text style={s.nowLabel}>NOW WATCHING</Text>
              <Text style={s.nowName} numberOfLines={2}>{current ? current.name : '—'}</Text>
              <View style={s.bigRow}>
                <View>
                  <Text style={s.label}>Remaining</Text>
                  <Text style={s.big}>{formatDistance(remaining)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={s.label}>Rings at</Text>
                  <Text style={[s.big, { color: GREEN }]}>{formatDistance(curRadius)}</Text>
                </View>
              </View>
              {status && status.alarmId === trip.queue[0] && (
                <Text style={s.small}>
                  {status.source}{status.accuracy ? ` · GPS ±${Math.round(status.accuracy)} m` : ''}
                  {status.error ? `\n${status.error}` : ''}
                </Text>
              )}
              <Text style={s.nextLine}>
                {nextAlarm ? `Next: ${nextAlarm.name}` : 'This is the last alarm'}
                {trip.queue.length > 2 ? `  (+${trip.queue.length - 2} more)` : ''}
              </Text>
              <View style={[s.row, { marginTop: 10 }]}>
                <Pressable style={[s.btn, s.btnGhost]} onPress={onNext}>
                  <Text style={[s.btnText, { color: '#333' }]}>{nextAlarm ? 'Skip to next' : 'Finish'}</Text>
                </Pressable>
                <Pressable style={[s.btn, { backgroundColor: RED }]} onPress={onStopAll}>
                  <Text style={s.btnText}>Stop all</Text>
                </Pressable>
              </View>
            </View>

            <Text style={s.section}>Queue</Text>
            {trip.queue.map((id, i) => {
              const a = byId[id];
              if (!a) return null;
              const last = i === trip.queue.length - 1;
              return (
                <View key={id} style={[s.item, i === 0 && { borderColor: GREEN }]}>
                  <View style={[s.badge, { backgroundColor: i === 0 ? GREEN : AMBER }]}><Text style={s.badgeText}>{i + 1}</Text></View>
                  <Pressable style={{ flex: 1 }} onPress={() => openEditor(a)}>
                    <Text style={s.itemName} numberOfLines={1}>{a.name}</Text>
                    <Text style={s.itemSub} numberOfLines={1}>{describe(a)}</Text>
                  </Pressable>
                  <Pressable onPress={() => moveInQueue(id, -1)} disabled={i === 0} hitSlop={6} style={s.arrow}><Text style={[s.arrowText, i === 0 && s.dim]}>▲</Text></Pressable>
                  <Pressable onPress={() => moveInQueue(id, 1)} disabled={last} hitSlop={6} style={s.arrow}><Text style={[s.arrowText, last && s.dim]}>▼</Text></Pressable>
                  {i > 0 && <Pressable onPress={() => removeFromQueue(id)} hitSlop={6} style={s.arrow}><Text style={[s.arrowText, { color: RED }]}>✕</Text></Pressable>}
                </View>
              );
            })}
            {alarms.some((a) => !trip.queue.includes(a.id)) && <Text style={s.section}>Other saved alarms</Text>}
            {alarms.filter((a) => !trip.queue.includes(a.id)).map((a) => (
              <View key={a.id} style={s.item}>
                <Pressable style={{ flex: 1 }} onPress={() => openEditor(a)}>
                  <Text style={s.itemName} numberOfLines={1}>{a.name}</Text>
                  <Text style={s.itemSub} numberOfLines={1}>{describe(a)}</Text>
                </Pressable>
                <Pressable style={s.addQ} onPress={() => addToQueue(a.id)}><Text style={s.addQText}>+ Queue</Text></Pressable>
              </View>
            ))}
          </>
        ) : (
          <>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={s.section}>My alarms ({alarms.length})</Text>
              <Pressable onPress={() => openEditor({ radius: 1000, mode: 'direct' })} hitSlop={8}>
                <Text style={s.link}>+ Add by coordinates</Text>
              </Pressable>
            </View>
            {alarms.length === 0 && (
              <Text style={s.empty}>
                No alarms yet. Press and hold a spot on the map, search for a place above, or add coordinates.
              </Text>
            )}
            {alarms.length > 0 && (
              <Text style={s.small}>Tick alarms for this trip. Numbers show the order they ring; ▲▼ changes it. ✎ edits.</Text>
            )}
            {sortedIdle.map((a) => {
              const i = selection.indexOf(a.id);
              const on = i >= 0;
              return (
                <View key={a.id} style={[s.item, on && { borderColor: AMBER, backgroundColor: '#FFFBF0' }]}>
                  <Pressable onPress={() => toggleSelect(a.id)} hitSlop={8} style={[s.check, on && { backgroundColor: AMBER, borderColor: AMBER }]}>
                    <Text style={s.checkText}>{on ? i + 1 : ''}</Text>
                  </Pressable>
                  <Pressable style={{ flex: 1 }} onPress={() => toggleSelect(a.id)} onLongPress={() => openEditor(a)}>
                    <Text style={s.itemName} numberOfLines={1}>{a.name}</Text>
                    <Text style={s.itemSub} numberOfLines={1}>{describe(a)}</Text>
                  </Pressable>
                  {on && (
                    <>
                      <Pressable onPress={() => moveInSelection(a.id, -1)} disabled={i === 0} hitSlop={6} style={s.arrow}><Text style={[s.arrowText, i === 0 && s.dim]}>▲</Text></Pressable>
                      <Pressable onPress={() => moveInSelection(a.id, 1)} disabled={i === selection.length - 1} hitSlop={6} style={s.arrow}><Text style={[s.arrowText, i === selection.length - 1 && s.dim]}>▼</Text></Pressable>
                    </>
                  )}
                  <Pressable onPress={() => openEditor(a)} hitSlop={6} style={s.arrow}><Text style={s.edit}>✎</Text></Pressable>
                </View>
              );
            })}
            <Pressable style={[s.mainBtn, (busy || !selection.length) && { opacity: 0.5 }]} onPress={onStart} disabled={busy}>
              <Text style={s.mainBtnText}>
                {busy ? 'Starting…' : selection.length > 1 ? `Start ${selection.length} alarms in order` : 'Start alarm'}
              </Text>
            </Pressable>
          </>
        )}
      </ScrollView>

      <AlarmEditor
        visible={!!editing}
        initial={editing}
        me={me}
        onSave={onSaveAlarm}
        onDelete={onDeleteAlarm}
        onCancel={() => { setEditing(null); setDraft(null); }}
        onDraftChange={setDraft}
      />

      <SettingsScreen
        visible={showSettings}
        onClose={() => setShowSettings(false)}
        settings={settings}
        setSettings={setSettings}
        locked={active}
      />

      {ringing && (
        <View style={s.overlay}>
          <Text style={s.overlayTitle}>Wake up!</Text>
          <Text style={s.overlayText}>{current ? current.name : 'Destination'}</Text>
          <Text style={s.overlayDist}>{formatDistance(remaining)} left</Text>
          <Pressable style={s.stopBig} onPress={onNext}>
            <Text style={s.stopBigText}>STOP</Text>
          </Pressable>
          <Text style={s.overlayNext}>{nextAlarm ? `Then watching: ${nextAlarm.name}` : 'Last alarm of this trip'}</Text>
          <Pressable style={s.snooze} onPress={onSnooze}>
            <Text style={s.snoozeText}>{`Remind me again at ${settings.snoozeFactor === 0.25 ? '¼' : '½'} the distance`}</Text>
          </Pressable>
          {nextAlarm && (
            <Pressable style={s.snooze} onPress={onStopAll}><Text style={s.snoozeText}>Stop all alarms</Text></Pressable>
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  searchRow: { flexDirection: 'row', padding: 8, gap: 8 },
  search: { flex: 1, borderWidth: 1, borderColor: '#ccd', borderRadius: 10, paddingHorizontal: 12, height: 44, fontSize: 15 },
  searchBtn: { backgroundColor: GREEN, borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center' },
  searchBtnText: { color: '#fff', fontWeight: '700' },
  gear: { width: 44, height: 44, borderRadius: 10, borderWidth: 1, borderColor: '#ccd', alignItems: 'center', justifyContent: 'center' },
  gearText: { fontSize: 22, color: '#333' },
  results: { position: 'absolute', top: 60, left: 8, right: 8, maxHeight: 300, backgroundColor: '#fff', zIndex: 10, borderRadius: 10, elevation: 8 },
  resultItem: { padding: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#ddd' },
  mapWrap: { flex: 1, minHeight: 200 },
  mapHint: { position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(255,255,255,.88)', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, fontSize: 12, color: '#444' },
  panel: { maxHeight: '48%', paddingHorizontal: 12, paddingTop: 8, borderTopWidth: 1, borderColor: '#eee' },
  section: { fontSize: 13, fontWeight: '800', color: '#444', marginTop: 10, marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 },
  link: { color: GREEN, fontWeight: '700', marginTop: 6 },
  empty: { color: '#888', marginVertical: 10, lineHeight: 20 },
  small: { fontSize: 12, color: '#777', marginBottom: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#e3e6e8', borderRadius: 12, padding: 10, marginTop: 6 },
  itemName: { fontSize: 15, fontWeight: '700', color: '#222' },
  itemSub: { fontSize: 12, color: '#777', marginTop: 1 },
  check: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: '#aab', alignItems: 'center', justifyContent: 'center' },
  checkText: { color: '#fff', fontWeight: '900' },
  badge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontWeight: '900' },
  arrow: { paddingHorizontal: 6, paddingVertical: 4 },
  arrowText: { fontSize: 16, color: '#555' },
  dim: { color: '#ccc' },
  edit: { fontSize: 18, color: GREEN },
  addQ: { borderWidth: 1, borderColor: GREEN, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4 },
  addQText: { color: GREEN, fontWeight: '700', fontSize: 12 },
  nowCard: { borderWidth: 2, borderColor: GREEN, borderRadius: 14, padding: 12, backgroundColor: '#F2FAF7' },
  nowLabel: { fontSize: 11, fontWeight: '800', color: GREEN, letterSpacing: 1 },
  nowName: { fontSize: 18, fontWeight: '800', color: '#111', marginTop: 2 },
  nextLine: { fontSize: 14, color: '#6B5200', fontWeight: '600', marginTop: 6 },
  bigRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  big: { fontSize: 28, fontWeight: '800', color: '#111' },
  label: { fontSize: 11, color: '#666', marginTop: 6, textTransform: 'uppercase', letterSpacing: 0.5 },
  btn: { flex: 1, backgroundColor: GREEN, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  btnGhost: { backgroundColor: '#e6ebea' },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  mainBtn: { backgroundColor: GREEN, borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginTop: 12 },
  mainBtnText: { color: '#fff', fontSize: 17, fontWeight: '800' },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: RED, alignItems: 'center', justifyContent: 'center', padding: 24, zIndex: 50 },
  overlayTitle: { color: '#fff', fontSize: 44, fontWeight: '900' },
  overlayText: { color: '#fff', fontSize: 18, fontWeight: '700', textAlign: 'center', marginTop: 8 },
  overlayDist: { color: '#fff', fontSize: 30, fontWeight: '800', marginTop: 12 },
  overlayNext: { color: '#fff', fontSize: 15, marginTop: 18, textAlign: 'center' },
  stopBig: { marginTop: 32, backgroundColor: '#fff', width: 180, height: 180, borderRadius: 90, alignItems: 'center', justifyContent: 'center' },
  stopBigText: { color: RED, fontSize: 36, fontWeight: '900' },
  snooze: { marginTop: 16, padding: 8 },
  snoozeText: { color: '#fff', textDecorationLine: 'underline', fontSize: 15 },
});
