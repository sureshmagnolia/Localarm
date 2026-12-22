import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as IntentLauncher from 'expo-intent-launcher';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';

import { MAP_HTML } from './src/mapHtml';
import { haversine, roadRoute, formatDistance } from './src/geo';
import { DEFAULTS, loadSettings } from './src/settings';
import {
  loadAlarms, loadSelection, saveSelection,
  upsertAlarm, deleteAlarm, newId, migrate,
} from './src/store';
import {
  startTrip, advance, stopAll, snoozeCurrent, updateQueue, loadTrip, loadStatus, syncConfig, setLockScreenMode,
} from './src/tracker';
import SettingsScreen from './src/SettingsScreen';
import AlarmEditor from './src/AlarmEditor';
import Drawer from './src/ui/Drawer';
import TripCard from './src/ui/TripCard';
import AddSheet from './src/ui/AddSheet';
import { C, shadow } from './src/ui/theme';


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

  const [menuOpen, setMenuOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [cardH, setCardH] = useState(200);
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [route, setRoute] = useState(null);
  const fitNext = useRef('all');

  const byId = useMemo(() => Object.fromEntries(alarms.map((a) => [a.id, a])), [alarms]);
  const active = !!trip.active && trip.queue.length > 0;
  const current = active ? byId[trip.queue[0]] : null;
  const nextAlarm = active ? byId[trip.queue[1]] : null;

  // ---------- load + sync ----------
  const refresh = useCallback(async () => {
    const [a, sel, t, st] = await Promise.all([loadAlarms(), loadSelection(), loadTrip(), loadStatus()]);
    setAlarms(a);
    setSelection(sel.filter((id) => a.some((x) => x.id === id)));
    setTrip(t);
    setStatus(st);
  }, []);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    (async () => {
      await migrate().catch(() => {});
      setSettings(await loadSettings());
      await refresh();
    })();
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
      const [t, st] = await Promise.all([loadTrip(), loadStatus()]);
      setTrip(t);
      setStatus(st);
    };
    const id = setInterval(tick, 1000);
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
      padBottom: cardH,
      topInset: insets.top,
    };
    fitNext.current = null;
    web.current.injectJavaScript(`window.update && window.update(${JSON.stringify(payload)}); true;`);
  }, [mapReady, me, status, alarms, selection, trip, route, draft, editing, cardH, insets.top]);

  // ---------- actions ----------
  const openEditor = (a) => {
    setMenuOpen(false);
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
      const agreed = await new Promise((res) => Alert.alert(
        'Location in the background',
        'Localarm collects location data to ring your arrival alarm when you get near your chosen place, ' +
        'even when the app is closed or not in use.\n\n' +
        'For "By road" alarms your location is sent to the OSRM routing service to get the road distance. ' +
        'It is not used for ads.\n\nIf you agree, choose "Allow all the time" on the next screen.',
        [
          { text: 'No thanks', style: 'cancel', onPress: () => res(false) },
          { text: 'Agree', onPress: () => res(true) },
        ],
        { cancelable: false }));
      if (!agreed) return false;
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
      setMenuOpen(false);
      fitNext.current = 'all';
      await refresh();
    } catch (e) {
      Alert.alert('Could not start', String(e && e.message ? e.message : e));
    } finally { setBusy(false); }
  };

  const onStopAll = async () => { await stopAll(); await refresh(); };
  const onNext = async () => { await advance(); await refresh(); };
  const onSnooze = async () => { await snoozeCurrent(settings.snoozeFactor || 0.5); await refresh(); };

  // ---------- derived ----------
  const remaining = active && status && status.alarmId === trip.queue[0]
    ? status.distance
    : current && me ? haversine(me, current) : null;
  const curRadius = current ? trip.radiusOverride || current.radius : null;
  const ringing = active && trip.triggered;

  // Push alarm / settings edits to a running trip (the native engine keeps its own copy).
  useEffect(() => { if (active) syncConfig(); }, [alarms, settings]);
  // Show the ringing screen over the lock screen.
  useEffect(() => { setLockScreenMode(ringing); }, [ringing]);
  const selectedAlarms = selection.map((id) => byId[id]).filter(Boolean);

  const openBattery = async () => {
    setMenuOpen(false);
    if (Platform.OS !== 'android') { Linking.openSettings(); return; }
    Alert.alert(
      'Keep Localarm running',
      'On the next screen find Localarm and choose "Don\'t optimise" / "Unrestricted". Also make sure Location is set to "Allow all the time".',
      [
        { text: 'App permissions', onPress: () => Linking.openSettings() },
        { text: 'Battery settings', onPress: async () => {
          try { await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS); }
          catch { Linking.openSettings(); }
        } },
      ],
    );
  };

  const afterSheet = (fn) => { setAddOpen(false); setTimeout(fn, 300); };

  const centerOnMe = () => {
    const p = me || (status && status.me);
    if (!p) { Alert.alert('Finding you…', 'Waiting for a GPS fix.'); return; }
    web.current && web.current.injectJavaScript(`window.centerOn && window.centerOn(${p.lat}, ${p.lng}); true;`);
  };

  // ---------- UI ----------
  return (
    <View style={s.root}>
      <StatusBar style="dark" />
      <WebView
        ref={web}
        originWhitelist={['*']}
        source={{ html: MAP_HTML, baseUrl: 'https://localarm.app/' }}
        onMessage={onMapMessage}
        javaScriptEnabled
        domStorageEnabled
        applicationNameForUserAgent="Localarm/1.0 (github.com/sureshmagnolia/localarm)"
        style={StyleSheet.absoluteFill}
      />

      {/* top-left menu button */}
      <Pressable style={[s.menuBtn, { top: insets.top + 10 }]} onPress={() => setMenuOpen(true)}>
        <Icon name="menu" size={24} color={C.ink} />
        {(active || selection.length > 0) && (
          <View style={[s.menuBadge, { backgroundColor: active ? C.green : C.amber }]}>
            <Text style={s.menuBadgeText}>{active ? trip.queue.length : selection.length}</Text>
          </View>
        )}
      </Pressable>
      {!active && alarms.length === 0 && (
        <View style={[s.hintBubble, { top: insets.top + 14 }]} pointerEvents="none">
          <Icon name="gesture-tap-hold" size={16} color={C.green} />
          <Text style={s.hintText}>Press & hold the map to add a place</Text>
        </View>
      )}

      {/* right-side floating buttons */}
      <View style={[s.fabCol, { bottom: cardH + 14 }]} pointerEvents="box-none">
        <Pressable style={s.fabSmall} onPress={centerOnMe}>
          <Icon name="crosshairs-gps" size={22} color={C.ink} />
        </Pressable>
        <Pressable style={s.fab} onPress={() => setAddOpen(true)}>
          <Icon name="plus" size={30} color="#fff" />
        </Pressable>
      </View>

      <TripCard
        active={active}
        current={current}
        next={nextAlarm}
        remaining={remaining}
        radius={curRadius}
        status={status && active && status.alarmId === trip.queue[0] ? status : null}
        queueLen={trip.queue.length}
        selected={selectedAlarms}
        onStart={onStart}
        onNext={onNext}
        onStopAll={() => Alert.alert('Stop all alarms?', 'This ends the trip.', [{ text: 'Cancel' }, { text: 'Stop all', style: 'destructive', onPress: onStopAll }])}
        onOpenMenu={() => setMenuOpen(true)}
        onAdd={() => setAddOpen(true)}
        busy={busy}
        bottomInset={insets.bottom}
        onLayout={(e) => setCardH(Math.round(e.nativeEvent.layout.height))}
      />

      <Drawer
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        topInset={insets.top}
        bottomInset={insets.bottom}
        me={me}
        alarms={alarms}
        byId={byId}
        selection={selection}
        trip={trip}
        active={active}
        busy={busy}
        onToggle={toggleSelect}
        onMoveSel={moveInSelection}
        onEdit={openEditor}
        onStart={onStart}
        onMoveQueue={moveInQueue}
        onRemoveQueue={removeFromQueue}
        onAddQueue={addToQueue}
        onAdd={() => { setMenuOpen(false); setAddOpen(true); }}
        onSettings={() => { setMenuOpen(false); setShowSettings(true); }}
        onBattery={openBattery}
      />

      <AddSheet
        visible={addOpen}
        me={me}
        onClose={() => setAddOpen(false)}
        onPick={(p) => afterSheet(() => openEditor({ ...p, radius: 1000, mode: 'direct' }))}
        onCoordinates={() => afterSheet(() => openEditor({ radius: 1000, mode: 'direct' }))}
        onHere={() => afterSheet(() => me ? openEditor({ lat: me.lat, lng: me.lng, radius: 1000, mode: 'direct' }) : Alert.alert('Finding you…', 'Waiting for a GPS fix.'))}
      />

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
        <View style={[s.overlay, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
          <Icon name="bell-ring" size={54} color="#fff" />
          <Text style={s.overlayTitle}>Wake up!</Text>
          <Text style={s.overlayText} numberOfLines={2}>{current ? current.name : 'Destination'}</Text>
          <Text style={s.overlayDist}>{formatDistance(remaining)} to go</Text>
          <Pressable style={s.stopBig} onPress={onNext}>
            <Text style={s.stopBigText}>STOP</Text>
          </Pressable>
          <View style={s.overlayNextBox}>
            <Icon name={nextAlarm ? 'arrow-right-circle' : 'flag-checkered'} size={18} color="#fff" />
            <Text style={s.overlayNext} numberOfLines={1}>{nextAlarm ? `Next: ${nextAlarm.name}` : 'Last alarm of this trip'}</Text>
          </View>
          <View style={s.overlayRow}>
            <Pressable style={s.overlayBtn} onPress={onSnooze}>
              <Icon name="alarm-snooze" size={18} color="#fff" />
              <Text style={s.overlayBtnText}>{`Again at ${settings.snoozeFactor === 0.25 ? '¼' : '½'}`}</Text>
            </Pressable>
            {nextAlarm && (
              <Pressable style={s.overlayBtn} onPress={onStopAll}>
                <Icon name="stop-circle-outline" size={18} color="#fff" />
                <Text style={s.overlayBtnText}>Stop all</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#e8eef0' },
  menuBtn: { position: 'absolute', left: 14, width: 48, height: 48, borderRadius: 16, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center', ...shadow },
  menuBadge: { position: 'absolute', top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, borderWidth: 2, borderColor: C.white },
  menuBadgeText: { color: '#fff', fontSize: 11, fontWeight: '900' },
  hintBubble: { position: 'absolute', left: 72, right: 70, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.95)', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, ...shadow, elevation: 3 },
  hintText: { fontSize: 13, fontWeight: '700', color: C.ink, flexShrink: 1 },
  fabCol: { position: 'absolute', right: 14, alignItems: 'center', gap: 12 },
  fab: { width: 60, height: 60, borderRadius: 20, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center', ...shadow },
  fabSmall: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center', ...shadow },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: C.red, alignItems: 'center', justifyContent: 'center', padding: 24, zIndex: 50 },
  overlayTitle: { color: '#fff', fontSize: 44, fontWeight: '900', marginTop: 6 },
  overlayText: { color: '#fff', fontSize: 20, fontWeight: '800', textAlign: 'center', marginTop: 6 },
  overlayDist: { color: 'rgba(255,255,255,0.9)', fontSize: 22, fontWeight: '700', marginTop: 8 },
  stopBig: { marginTop: 30, backgroundColor: '#fff', width: 180, height: 180, borderRadius: 90, alignItems: 'center', justifyContent: 'center', ...shadow },
  stopBigText: { color: C.red, fontSize: 38, fontWeight: '900', letterSpacing: 1 },
  overlayNextBox: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 26, backgroundColor: 'rgba(0,0,0,0.18)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, maxWidth: '100%' },
  overlayNext: { color: '#fff', fontSize: 15, fontWeight: '700', flexShrink: 1 },
  overlayRow: { flexDirection: 'row', gap: 12, marginTop: 16 },
  overlayBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.7)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 9 },
  overlayBtnText: { color: '#fff', fontWeight: '800' },
});
