import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View, Platform, Linking, Alert } from 'react-native';
import * as IntentLauncher from 'expo-intent-launcher';
import Constants from 'expo-constants';
import { SOUNDS, saveSettings, savePlaces } from './settings';
import { preview } from './alarm';

const GREEN = '#0E7C66';

function Chips({ options, value, onChange }) {
  return (
    <View style={s.chips}>
      {options.map(([v, label]) => (
        <Pressable key={String(v)} onPress={() => onChange(v)} style={[s.chip, value === v && s.chipOn]}>
          <Text style={[s.chipText, value === v && s.chipTextOn]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Section({ title, hint, children }) {
  return (
    <View style={s.section}>
      <Text style={s.title}>{title}</Text>
      {hint ? <Text style={s.hint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

export default function SettingsScreen({ visible, onClose, settings, setSettings, places, setPlaces, locked }) {
  const update = (patch) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveSettings(next);
  };

  const removePlace = (i) => {
    Alert.alert('Remove saved place?', places[i].name, [
      { text: 'Cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => {
        const next = places.filter((_, j) => j !== i);
        setPlaces(next); savePlaces(next);
      } },
    ]);
  };

  const openBattery = async () => {
    if (Platform.OS !== 'android') return;
    try {
      await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
    } catch {
      Linking.openSettings();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={s.header}>
        <Text style={s.headerText}>Settings</Text>
        <Pressable onPress={onClose} style={s.done}><Text style={s.doneText}>Done</Text></Pressable>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <Section title="Alarm sound" hint="Tap a sound to hear it.">
          <Chips
            options={Object.keys(SOUNDS).map((k) => [k, SOUNDS[k].label])}
            value={settings.sound}
            onChange={(v) => { update({ sound: v }); preview(v, settings.volume); }}
          />
        </Section>

        <Section title="Volume">
          <Chips
            options={[[0.25, '25%'], [0.5, '50%'], [0.75, '75%'], [1.0, '100%']]}
            value={settings.volume}
            onChange={(v) => { update({ volume: v }); preview(settings.sound, v); }}
          />
        </Section>

        <Section title="Vibrate">
          <View style={s.row}>
            <Text style={s.rowText}>Vibrate while ringing</Text>
            <Switch value={settings.vibrate} onValueChange={(v) => update({ vibrate: v })} trackColor={{ true: GREEN }} />
          </View>
        </Section>

        <Section title="Auto-stop" hint="Stop ringing (and end the trip) if nobody presses STOP.">
          <Chips
            options={[[0, 'Never'], [1, '1 min'], [3, '3 min'], [5, '5 min'], [10, '10 min']]}
            value={settings.autoStopMin}
            onChange={(v) => update({ autoStopMin: v })}
          />
        </Section>

        <Section title="Snooze" hint='"Remind me again" rings once more when you are this much closer.'>
          <Chips
            options={[[0.5, 'At ½ distance'], [0.25, 'At ¼ distance']]}
            value={settings.snoozeFactor}
            onChange={(v) => update({ snoozeFactor: v })}
          />
        </Section>

        <Section
          title="GPS accuracy"
          hint={locked ? 'Applies from the next trip.' : 'Battery saver checks less often and is less precise (about 50–100 m). Fine for alarm distances of 1 km or more.'}
        >
          <Chips
            options={[['high', 'High accuracy'], ['balanced', 'Battery saver']]}
            value={settings.accuracy}
            onChange={(v) => update({ accuracy: v })}
          />
        </Section>

        <Section title="Saved places" hint="Save a destination with ☆ on the main screen.">
          {places.length === 0 ? (
            <Text style={s.empty}>No saved places yet.</Text>
          ) : places.map((p, i) => (
            <View key={i} style={s.placeRow}>
              <Text style={s.placeText} numberOfLines={2}>★ {p.name}</Text>
              <Pressable onPress={() => removePlace(i)} hitSlop={10}><Text style={s.remove}>Remove</Text></Pressable>
            </View>
          ))}
        </Section>

        {Platform.OS === 'android' && (
          <Section title="Battery optimisation" hint='Find Localarm in the list and choose "Don&apos;t optimise" / "Unrestricted" so the alarm keeps running on long trips.'>
            <Pressable style={s.btn} onPress={openBattery}><Text style={s.btnText}>Open battery settings</Text></Pressable>
            <Pressable style={[s.btn, s.btnOutline]} onPress={() => Linking.openSettings()}>
              <Text style={[s.btnText, { color: GREEN }]}>Open app permissions</Text>
            </Pressable>
          </Section>
        )}

        <Text style={s.about}>
          Localarm {Constants.expoConfig?.version || ''} · Maps © OpenStreetMap contributors · Routing by OSRM
        </Text>
      </ScrollView>
    </Modal>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 44, paddingBottom: 12, borderBottomWidth: 1, borderColor: '#eee' },
  headerText: { fontSize: 22, fontWeight: '800' },
  done: { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: GREEN, borderRadius: 10 },
  doneText: { color: '#fff', fontWeight: '700' },
  section: { marginBottom: 22 },
  title: { fontSize: 16, fontWeight: '700', color: '#222' },
  hint: { fontSize: 12, color: '#777', marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: { borderWidth: 1, borderColor: GREEN, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 7 },
  chipOn: { backgroundColor: GREEN },
  chipText: { color: GREEN, fontWeight: '600' },
  chipTextOn: { color: '#fff' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  rowText: { fontSize: 15, color: '#333' },
  empty: { color: '#999', marginTop: 6 },
  placeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#ddd', gap: 10 },
  placeText: { flex: 1, fontSize: 14 },
  remove: { color: '#B3261E', fontWeight: '600' },
  btn: { backgroundColor: GREEN, borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 8 },
  btnOutline: { backgroundColor: '#fff', borderWidth: 1, borderColor: GREEN },
  btnText: { color: '#fff', fontWeight: '700' },
  about: { textAlign: 'center', color: '#999', fontSize: 12, marginTop: 10 },
});
