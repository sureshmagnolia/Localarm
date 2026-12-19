// Bottom sheet drawn as a layer of the main screen (not a separate Modal
// window). Android reports keyboard size reliably only for the main window,
// so the sheet can always sit right above the keyboard.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Dimensions, Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function Sheet({ visible, onClose, children, style, maxFraction = 0.85 }) {
  const insets = useSafeAreaInsets();
  const screenH = Dimensions.get('screen').height;
  const y = useRef(new Animated.Value(screenH)).current;
  const fade = useRef(new Animated.Value(0)).current;
  const [containerH, setContainerH] = useState(0);
  const [kb, setKb] = useState({ open: false, top: null, height: 0 });

  // slide in / out (always mounted, so the animation always has a view)
  useEffect(() => {
    Animated.parallel([
      Animated.spring(y, { toValue: visible ? 0 : screenH, useNativeDriver: true, bounciness: 0, speed: 16 }),
      Animated.timing(fade, { toValue: visible ? 1 : 0, duration: 200, useNativeDriver: true }),
    ]).start();
    if (!visible) Keyboard.dismiss();
  }, [visible]);

  // keyboard tracking
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) =>
      setKb({ open: true, top: e.endCoordinates.screenY, height: e.endCoordinates.height }));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKb({ open: false, top: null, height: 0 }));
    return () => { show.remove(); hide.remove(); };
  }, []);

  // Android back button closes the sheet
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose && onClose(); return true; });
    return () => sub.remove();
  }, [visible, onClose]);

  // Lift = how much of our container the keyboard covers. If the window was
  // resized for the keyboard, the container shrinks and this becomes 0.
  let lift = 0;
  if (kb.open && containerH) {
    lift = kb.top != null ? containerH - kb.top : kb.height;
    lift = Math.max(0, Math.min(Math.round(lift), Math.round(kb.height || lift)));
  }
  const space = containerH ? containerH - lift - insets.top - 8 : undefined;
  const maxHeight = space ? (kb.open ? space : Math.min(space, containerH * maxFraction)) : undefined;

  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents={visible ? 'auto' : 'none'}
      onLayout={(e) => setContainerH(e.nativeEvent.layout.height)}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.3)', opacity: fade }]}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <Animated.View
        style={[
          s.sheet,
          style,
          {
            bottom: lift,
            maxHeight,
            paddingBottom: kb.open ? 12 : 20 + insets.bottom,
            transform: [{ translateY: y }],
          },
        ]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  sheet: {
    position: 'absolute', left: 0, right: 0,
    backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 16,
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: -2 }, elevation: 16,
  },
});
