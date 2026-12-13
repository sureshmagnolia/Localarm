// Bottom card: what is being watched now, how far, and what is next.
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { formatDistance } from '../geo';
import { C, shadow } from './theme';

function Pulse({ color }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(a, { toValue: 1, duration: 1400, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, []);
  return (
    <View style={{ width: 14, height: 14, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{
        position: 'absolute', width: 14, height: 14, borderRadius: 7, backgroundColor: color,
        opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }),
        transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [1, 2.4] }) }],
      }} />
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
    </View>
  );
}

function Pill({ icon, text, color = C.green, bg = C.greenSoft }) {
  return (
    <View style={[s.pill, { backgroundColor: bg }]}>
      <Icon name={icon} size={13} color={color} />
      <Text style={[s.pillText, { color }]}>{text}</Text>
    </View>
  );
}

export default function TripCard({
  active, current, next, remaining, radius, status, queueLen,
  selected, onStart, onNext, onStopAll, onOpenMenu, onAdd, busy, onLayout, bottomInset,
}) {
  const pad = { paddingBottom: 14 + bottomInset };

  if (active && current) {
    const start = status && status.startDistance;
    let pct = 0;
    if (start && remaining != null && start > radius) {
      pct = Math.min(1, Math.max(0, (start - remaining) / (start - radius)));
    }
    const left = queueLen - 2;
    return (
      <View style={[s.card, pad]} onLayout={onLayout}>
        <View style={s.grab} />
        <View style={s.row}>
          <Pulse color={C.green} />
          <Text style={s.kicker}>ON THE WAY TO</Text>
          <View style={{ flex: 1 }} />
          <Pressable onPress={onNext} style={s.iconBtn} hitSlop={6}>
            <Icon name={next ? 'skip-next' : 'flag-checkered'} size={20} color={C.ink} />
          </Pressable>
          <Pressable onPress={onStopAll} style={[s.iconBtn, { backgroundColor: C.redSoft }]} hitSlop={6}>
            <Icon name="stop" size={20} color={C.red} />
          </Pressable>
        </View>
        <Text style={s.name} numberOfLines={1}>{current.name}</Text>

        <View style={[s.row, { alignItems: 'flex-end', marginTop: 2 }]}>
          <Text style={s.big}>{formatDistance(remaining)}</Text>
          <Text style={s.bigSub}> to go</Text>
          <View style={{ flex: 1 }} />
          <Pill icon="bell-ring-outline" text={`at ${formatDistance(radius)}`} />
          <Pill icon={current.mode === 'road' ? 'road-variant' : 'ruler'} text={current.mode === 'road' ? 'road' : 'direct'} color={C.sub} bg={C.bg} />
        </View>

        <View style={s.track}>
          <View style={[s.fill, { width: `${pct * 100}%` }]} />
          <View style={[s.bus, { left: `${pct * 100}%` }]}>
            <Icon name="bus-side" size={16} color={C.green} />
          </View>
          <View style={s.flagEnd}><Icon name="bell-ring" size={14} color={C.green} /></View>
        </View>

        {status && status.error ? <Text style={s.warn}>{status.error}</Text> : null}

        <View style={s.divider} />
        <View style={s.row}>
          <View style={[s.dot, { backgroundColor: next ? C.amber : C.line }]} />
          <Text style={s.nextLabel}>NEXT</Text>
          <Text style={s.nextName} numberOfLines={1}>{next ? next.name : 'Last stop — nothing after this'}</Text>
          {left > 0 && <Text style={s.more}>+{left}</Text>}
          <Pressable onPress={onOpenMenu} hitSlop={8}><Icon name="format-list-numbered" size={20} color={C.sub} /></Pressable>
        </View>
      </View>
    );
  }

  if (selected.length) {
    return (
      <View style={[s.card, pad]} onLayout={onLayout}>
        <View style={s.grab} />
        <View style={s.row}>
          <Icon name="map-marker-path" size={18} color={C.amber} />
          <Text style={[s.kicker, { color: '#8A6500' }]}>READY · {selected.length} ALARM{selected.length > 1 ? 'S' : ''}</Text>
          <View style={{ flex: 1 }} />
          <Pressable onPress={onOpenMenu} hitSlop={8}><Text style={s.link}>Change</Text></Pressable>
        </View>
        <Text style={s.name} numberOfLines={1}>1. {selected[0].name}</Text>
        {selected[1] && <Text style={s.readyNext} numberOfLines={1}>then {selected[1].name}{selected.length > 2 ? `  +${selected.length - 2} more` : ''}</Text>}
        <Pressable style={[s.start, busy && { opacity: 0.6 }]} onPress={onStart} disabled={busy}>
          <Icon name="play" size={22} color="#fff" />
          <Text style={s.startText}>{busy ? 'Starting…' : selected.length > 1 ? 'Start trip' : 'Start alarm'}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[s.card, pad]} onLayout={onLayout}>
      <View style={s.grab} />
      <View style={[s.row, { gap: 12 }]}>
        <View style={s.hello}><Icon name="map-marker-plus" size={26} color={C.green} /></View>
        <View style={{ flex: 1 }}>
          <Text style={s.helloTitle}>Where are you going?</Text>
          <Text style={s.helloSub}>Press and hold the map, or tap + to search or enter coordinates.</Text>
        </View>
      </View>
      <View style={[s.row, { marginTop: 12, gap: 10 }]}>
        <Pressable style={[s.ghost, { flex: 1 }]} onPress={onOpenMenu}>
          <Icon name="bookmark-multiple-outline" size={18} color={C.green} />
          <Text style={s.ghostText}>Saved alarms</Text>
        </Pressable>
        <Pressable style={[s.ghost, { flex: 1 }]} onPress={onAdd}>
          <Icon name="magnify" size={18} color={C.green} />
          <Text style={s.ghostText}>Find a place</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: C.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 6, ...shadow },
  grab: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  kicker: { fontSize: 11, fontWeight: '800', letterSpacing: 1, color: C.green, marginLeft: 2 },
  name: { fontSize: 19, fontWeight: '800', color: C.ink, marginTop: 4 },
  big: { fontSize: 34, fontWeight: '900', color: C.ink, letterSpacing: -0.5 },
  bigSub: { fontSize: 15, color: C.sub, marginBottom: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4, marginBottom: 6 },
  pillText: { fontSize: 12, fontWeight: '700' },
  track: { height: 8, borderRadius: 4, backgroundColor: C.bg, marginTop: 10, marginBottom: 6, marginRight: 14 },
  fill: { height: 8, borderRadius: 4, backgroundColor: C.green },
  bus: { position: 'absolute', top: -9, marginLeft: -9, backgroundColor: C.white, borderRadius: 12, padding: 2, ...shadow, elevation: 3 },
  flagEnd: { position: 'absolute', right: -14, top: -4 },
  warn: { fontSize: 11, color: '#8A6500', marginTop: 4 },
  divider: { height: 1, backgroundColor: C.line, marginVertical: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  nextLabel: { fontSize: 11, fontWeight: '800', color: '#8A6500', letterSpacing: 1 },
  nextName: { flex: 1, fontSize: 14, fontWeight: '600', color: C.ink },
  more: { fontSize: 12, fontWeight: '800', color: C.sub, backgroundColor: C.bg, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
  link: { color: C.green, fontWeight: '800' },
  readyNext: { color: C.sub, marginTop: 2 },
  start: { flexDirection: 'row', gap: 8, backgroundColor: C.green, borderRadius: 16, paddingVertical: 15, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  startText: { color: '#fff', fontSize: 17, fontWeight: '900' },
  hello: { width: 48, height: 48, borderRadius: 24, backgroundColor: C.greenSoft, alignItems: 'center', justifyContent: 'center' },
  helloTitle: { fontSize: 18, fontWeight: '800', color: C.ink },
  helloSub: { fontSize: 13, color: C.sub, marginTop: 2, lineHeight: 18 },
  ghost: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 14, paddingVertical: 12, backgroundColor: C.greenSoft },
  ghostText: { color: C.green, fontWeight: '800' },
});
