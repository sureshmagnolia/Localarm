// How far a bottom sheet must be lifted so the keyboard doesn't cover it.
//
// Android with edge-to-edge does not resize Modal windows for the keyboard
// (and some phones do), so instead of guessing we compare the keyboard's top
// edge with the bottom of our own container. If the window was resized the
// lift comes out as 0; if not, it is the keyboard height.
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

export default function useKeyboardLift() {
  const [lift, setLift] = useState(0);
  const [open, setOpen] = useState(false);
  const [height, setHeight] = useState(0);
  const containerH = useRef(0);
  const kbTop = useRef(null);

  const recompute = () => {
    if (kbTop.current == null || !containerH.current) { setLift(0); return; }
    setLift(Math.max(0, Math.round(containerH.current - kbTop.current)));
  };

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const a = Keyboard.addListener(showEvt, (e) => {
      kbTop.current = e.endCoordinates.screenY;
      setOpen(true);
      recompute();
    });
    const b = Keyboard.addListener(hideEvt, () => {
      kbTop.current = null;
      setOpen(false);
      setLift(0);
    });
    return () => { a.remove(); b.remove(); };
  }, []);

  // Put on the full-screen container inside the Modal.
  const onContainerLayout = (e) => {
    containerH.current = e.nativeEvent.layout.height;
    setHeight(e.nativeEvent.layout.height);
    recompute();
  };

  // Height left for the sheet above the keyboard
  const space = height ? height - lift : 0;
  return { lift, keyboardOpen: open, onContainerLayout, space };
}
