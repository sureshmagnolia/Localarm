// Collapsible side menu: trip queue, saved alarms, add, settings, help.
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated, BackHandler, Dimensions, PanResponder, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { formatDistance, haversine } from '../geo';
import { C, shadow } from './theme';

const W = Math.min(360, Math.round(Dimensions.get('window').width * 0.86));

function SectionTitle({ icon, text, right }) {
  return (
    <View style={s.secRow}>
      <Icon name={icon} size={16} color={C.sub} />
      <Text style={s.secText}>{text}</Text>
      <View style={{ flex: 1 }} />
      {right}
    </View>
  );
}

function MenuItem({ icon, label, sub, onPress, color = C.ink }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.menuItem, pressed && { backgroundColor: C.bg }]}>
      <View style={s.menuIcon}><Icon name={icon} size={20} color={color} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[s.menuLabel, { color }]}>{label}</Text>
        {sub ? <Text style={s.menuSub}>{sub}</Text> : null}
      </View>
      <Icon name="chevron-right" size={20} color="#b5bcba" />
    </Pressable>
  );
}

export default function Drawer(props) {
  const {
    open, onClose, topInset, bottomInset, me, alarms, byId, selection, trip, active, busy,
    onToggle, onMoveSel, onEdit, onStart, onMoveQueue, onRemoveQueue, onAddQueue,
    onAdd, onSettings, onBattery,
  } = props;
  const x = useRef(new Animated.Value(-W)).current;
  const [help, setHelp] = useState(false);

  // The panel is always mounted (off-screen when closed) so the slide
  // animation always has a view to move.
  useEffect(() => {
    Animated.spring(x, { toValue: open ? 0 : -W, useNativeDriver: true, bounciness: 0, speed: 18 }).start();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [open]);

  // Swipe left to close
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderMove: (_, g) => x.setValue(Math.min(0, g.dx)),
    onPanResponderRelease: (_, g) => {
      if (g.dx < -W / 4 || g.vx < -0.6) onCloseRef.current();
      else Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    },
  })).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const backdrop = x.interpolate({ inputRange: [-W, 0], outputRange: [0, 0.35] });
  const away = (a) => (me ? formatDistance(haversine(me, a)) + ' away' : '');
  const desc = (a) => `${formatDistance(a.radius)} · ${a.mode === 'road' ? 'by road' : 'direct'}${me ? ' · ' + away(a) : ''}`;

  const idleSorted = [
    ...selection.map((id) => byId[id]).filter(Boolean),
    ...alarms.filter((a) => !selection.includes(a.id)),
  ];
  const others = active ? alarms.filter((a) => !trip.queue.includes(a.id)) : [];

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'box-none' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: backdrop }]} pointerEvents={open ? 'auto' : 'none'}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <Animated.View {...pan.panHandlers} style={[s.panel, { width: W, paddingTop: topInset + 10, transform: [{ translateX: x }] }]}>
        <View style={s.header}>
          <View style={s.logo}><Icon name="bell-ring" size={22} color="#fff" /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>Localarm</Text>
            <Text style={s.subtitle}>{active ? 'Trip running' : `${alarms.length} saved alarm${alarms.length === 1 ? '' : 's'}`}</Text>
          </View>
          <Pressable onPress={onClose} hitSlop={10} style={s.close}><Icon name="chevron-left" size={26} color={C.ink} /></Pressable>
        </View>

        <ScrollView contentContainerStyle={{ paddingBottom: bottomInset + 24 }} showsVerticalScrollIndicator={false}>
          {active && (
            <>
              <SectionTitle icon="map-marker-path" text="THIS TRIP" />
              {trip.queue.map((id, i) => {
                const a = byId[id];
                if (!a) return null;
                const last = i === trip.queue.length - 1;
                return (
                  <View key={id} style={[s.item, i === 0 && s.itemNow]}>
                    <View style={[s.num, { backgroundColor: i === 0 ? C.green : C.amber }]}>
                      {i === 0 ? <Icon name="crosshairs-gps" size={14} color="#fff" /> : <Text style={s.numText}>{i + 1}</Text>}
                    </View>
                    <Pressable style={{ flex: 1 }} onPress={() => onEdit(a)}>
                      <Text style={s.itemName} numberOfLines={1}>{a.name}</Text>
                      <Text style={s.itemSub} numberOfLines={1}>{i === 0 ? 'Watching now · ' : ''}{desc(a)}</Text>
                    </Pressable>
                    <Pressable disabled={i === 0} onPress={() => onMoveQueue(id, -1)} hitSlop={6}><Icon name="chevron-up" size={22} color={i === 0 ? '#d4d9d8' : C.sub} /></Pressable>
                    <Pressable disabled={last} onPress={() => onMoveQueue(id, 1)} hitSlop={6}><Icon name="chevron-down" size={22} color={last ? '#d4d9d8' : C.sub} /></Pressable>
                    {i > 0 && <Pressable onPress={() => onRemoveQueue(id)} hitSlop={6}><Icon name="close" size={18} color={C.red} /></Pressable>}
                  </View>
                );
              })}
              {others.length > 0 && <SectionTitle icon="bookmark-multiple-outline" text="ADD TO THIS TRIP" />}
              {others.map((a) => (
                <View key={a.id} style={s.item}>
                  <Pressable style={{ flex: 1 }} onPress={() => onEdit(a)}>
                    <Text style={s.itemName} numberOfLines={1}>{a.name}</Text>
                    <Text style={s.itemSub} numberOfLines={1}>{desc(a)}</Text>
                  </Pressable>
                  <Pressable style={s.addQ} onPress={() => onAddQueue(a.id)}>
                    <Icon name="plus" size={14} color={C.green} /><Text style={s.addQText}>Queue</Text>
                  </Pressable>
                </View>
              ))}
            </>
          )}

          {!active && (
            <>
              <SectionTitle
                icon="bookmark-multiple-outline"
                text="SAVED ALARMS"
                right={<Pressable onPress={onAdd} hitSlop={8} style={s.addSmall}><Icon name="plus" size={16} color={C.green} /><Text style={s.addSmallText}>New</Text></Pressable>}
              />
              {alarms.length === 0 ? (
                <View style={s.empty}>
                  <Icon name="gesture-tap-hold" size={34} color={C.green} />
                  <Text style={s.emptyText}>No alarms yet. Press and hold a spot on the map, or tap New to search or type coordinates.</Text>
                </View>
              ) : (
                <Text style={s.helpLine}>Tick alarms for your trip. The numbers are the ringing order.</Text>
              )}
              {idleSorted.map((a) => {
                const i = selection.indexOf(a.id);
                const on = i >= 0;
                const last = i === selection.length - 1;
                return (
                  <View key={a.id} style={[s.item, on && s.itemOn]}>
                    <Pressable onPress={() => onToggle(a.id)} hitSlop={8} style={[s.check, on && { backgroundColor: C.amber, borderColor: C.amber }]}>
                      {on ? <Text style={s.numText}>{i + 1}</Text> : null}
                    </Pressable>
                    <Pressable style={{ flex: 1 }} onPress={() => onToggle(a.id)}>
                      <Text style={s.itemName} numberOfLines={1}>{a.name}</Text>
                      <Text style={s.itemSub} numberOfLines={1}>{desc(a)}</Text>
                    </Pressable>
                    {on && selection.length > 1 && (
                      <>
                        <Pressable disabled={i === 0} onPress={() => onMoveSel(a.id, -1)} hitSlop={6}><Icon name="chevron-up" size={22} color={i === 0 ? '#d4d9d8' : C.sub} /></Pressable>
                        <Pressable disabled={last} onPress={() => onMoveSel(a.id, 1)} hitSlop={6}><Icon name="chevron-down" size={22} color={last ? '#d4d9d8' : C.sub} /></Pressable>
                      </>
                    )}
                    <Pressable onPress={() => onEdit(a)} hitSlop={8}><Icon name="pencil-outline" size={19} color={C.green} /></Pressable>
                  </View>
                );
              })}
              {selection.length > 0 && (
                <Pressable style={[s.start, busy && { opacity: 0.6 }]} onPress={onStart} disabled={busy}>
                  <Icon name="play" size={20} color="#fff" />
                  <Text style={s.startText}>{busy ? 'Starting…' : selection.length > 1 ? `Start trip · ${selection.length} alarms` : 'Start alarm'}</Text>
                </Pressable>
              )}
            </>
          )}

          <SectionTitle icon="dots-grid" text="MORE" />
          <View style={s.menuBox}>
            <MenuItem icon="map-marker-plus-outline" label="Add alarm" sub="Search a place or enter coordinates" onPress={onAdd} color={C.green} />
            <MenuItem icon="cog-outline" label="Settings" sub="Sound, vibration, auto-stop, GPS" onPress={onSettings} />
            <MenuItem icon="battery-heart-variant" label="Battery & permissions" sub="Keep alarms alive on long trips" onPress={onBattery} />
            <MenuItem icon="help-circle-outline" label="How it works" onPress={() => setHelp(!help)} />
          </View>
          {help && (
            <View style={s.helpBox}>
              <Text style={s.helpH}>Adding places</Text>
              <Text style={s.helpT}>• Press and hold anywhere on the map{'\n'}• + button → search by name, or type/paste coordinates or a Google Maps link</Text>
              <Text style={s.helpH}>Straight line vs by road</Text>
              <Text style={s.helpT}>Straight line uses GPS only and works offline. By road asks the free OSRM service for the driving distance from where you are, every 15–45 s, and estimates in between. It is the best car route, so add a little margin if your bus takes a longer way.</Text>
              <Text style={s.helpH}>Trips with many stops</Text>
              <Text style={s.helpT}>Tick several alarms. Only #1 is watched; when you press STOP it moves to #2, and so on. The notification shows the current and next stop.</Text>
            </View>
          )}
          <Text style={s.foot}>Maps © OpenStreetMap contributors · Routing OSRM</Text>
        </ScrollView>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  panel: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: C.white, paddingHorizontal: 14, borderTopRightRadius: 22, borderBottomRightRadius: 22, ...shadow },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 12, borderBottomWidth: 1, borderColor: C.line },
  logo: { width: 42, height: 42, borderRadius: 13, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '900', color: C.ink },
  subtitle: { fontSize: 12, color: C.sub, marginTop: 1 },
  close: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
  secRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 18, marginBottom: 6 },
  secText: { fontSize: 11, fontWeight: '900', color: C.sub, letterSpacing: 1 },
  helpLine: { fontSize: 12, color: C.sub, marginBottom: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: C.line, marginTop: 6, backgroundColor: C.white },
  itemOn: { borderColor: '#F1D58A', backgroundColor: C.amberSoft },
  itemNow: { borderColor: C.green, backgroundColor: C.greenSoft },
  itemName: { fontSize: 15, fontWeight: '700', color: C.ink },
  itemSub: { fontSize: 12, color: C.sub, marginTop: 1 },
  check: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: '#b9c1bf', alignItems: 'center', justifyContent: 'center' },
  num: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  numText: { color: '#fff', fontWeight: '900', fontSize: 13 },
  addQ: { flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: C.greenSoft },
  addQText: { color: C.green, fontWeight: '800', fontSize: 12 },
  addSmall: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: C.greenSoft },
  addSmallText: { color: C.green, fontWeight: '800', fontSize: 12 },
  empty: { alignItems: 'center', padding: 18, gap: 8, backgroundColor: C.bg, borderRadius: 14 },
  emptyText: { textAlign: 'center', color: C.sub, lineHeight: 19 },
  start: { flexDirection: 'row', gap: 8, backgroundColor: C.green, borderRadius: 14, paddingVertical: 13, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  startText: { color: '#fff', fontSize: 15, fontWeight: '900' },
  menuBox: { borderRadius: 14, borderWidth: 1, borderColor: C.line, overflow: 'hidden' },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  menuIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
  menuLabel: { fontSize: 15, fontWeight: '700' },
  menuSub: { fontSize: 12, color: C.sub, marginTop: 1 },
  helpBox: { backgroundColor: C.bg, borderRadius: 14, padding: 12, marginTop: 8 },
  helpH: { fontWeight: '800', color: C.ink, marginTop: 6 },
  helpT: { color: C.sub, fontSize: 13, lineHeight: 19, marginTop: 2 },
  foot: { textAlign: 'center', color: '#a3aba9', fontSize: 11, marginTop: 16 },
});
