import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

const LOADING_SPRITE = require('../../../assets/loading-sprite.png');

const FRAME_W = 240;
const FRAME_H = 149;
const COLS = 5;
const ROWS = 6;
const TOTAL_FRAMES = 30;
const FRAME_INTERVAL_MS = 100;

interface AppSplashScreenProps {
  readyToDismiss: boolean;
  onFinish: () => void;
}

/**
 * Màn hình loading khởi động song ngữ VI/EN chạy mượt trên cả Expo Go Android lẫn APK
 * bằng sprite sheet PNG thuần native (không phụ thuộc Fresco animated-gif trên Android).
 */
export const AppSplashScreen: React.FC<AppSplashScreenProps> = ({ readyToDismiss, onFinish }) => {
  const { i18n } = useTranslation();
  const isEn = !i18n.language?.startsWith('vi');

  const frameX = useRef(new Animated.Value(0)).current;
  const frameY = useRef(new Animated.Value(0)).current;
  const containerOpacity = useRef(new Animated.Value(1)).current;
  const barTranslateX = useRef(new Animated.Value(-80)).current;
  const dot1 = useRef(new Animated.Value(0.3)).current;
  const dot2 = useRef(new Animated.Value(0.3)).current;
  const dot3 = useRef(new Animated.Value(0.3)).current;
  const dismissedRef = useRef(false);

  // Chạy animation 30 frame bằng Animated.Value (0 React re-render mỗi frame)
  useEffect(() => {
    let idx = 0;
    const timer = setInterval(() => {
      idx = (idx + 1) % TOTAL_FRAMES;
      const col = idx % COLS;
      const row = Math.floor(idx / COLS);
      frameX.setValue(-col * FRAME_W);
      frameY.setValue(-row * FRAME_H);
    }, FRAME_INTERVAL_MS);

    const barLoop = Animated.loop(
      Animated.timing(barTranslateX, {
        toValue: 160,
        duration: 1100,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      })
    );
    barLoop.start();

    const makeDotLoop = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, { toValue: 1, duration: 350, useNativeDriver: true }),
          Animated.timing(val, { toValue: 0.25, duration: 450, useNativeDriver: true }),
          Animated.delay(300 - delay),
        ])
      );
    const d1 = makeDotLoop(dot1, 0);
    const d2 = makeDotLoop(dot2, 150);
    const d3 = makeDotLoop(dot3, 300);
    d1.start();
    d2.start();
    d3.start();

    return () => {
      clearInterval(timer);
      barLoop.stop();
      d1.stop();
      d2.stop();
      d3.stop();
    };
  }, [barTranslateX, dot1, dot2, dot3, frameX, frameY]);

  useEffect(() => {
    if (!readyToDismiss || dismissedRef.current) return;
    dismissedRef.current = true;
    Animated.timing(containerOpacity, {
      toValue: 0,
      duration: 360,
      easing: Easing.out(Easing.ease),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) onFinish();
    });
  }, [readyToDismiss, containerOpacity, onFinish]);

  return (
    <Animated.View
      style={[styles.overlay, { opacity: containerOpacity }]}
      pointerEvents={readyToDismiss ? 'none' : 'auto'}
      accessibilityRole="progressbar"
      accessibilityLabel={isEn ? 'Loading' : 'Đang tải'}
    >
      <View style={styles.spriteViewport}>
        <Animated.View
          style={{
            width: FRAME_W * COLS,
            height: FRAME_H * ROWS,
            transform: [{ translateX: frameX }, { translateY: frameY }],
          }}
        >
          <Image
            source={LOADING_SPRITE}
            style={styles.spriteImage}
            fadeDuration={0}
            resizeMode="stretch"
          />
        </Animated.View>
      </View>

      <View style={styles.labelRow}>
        <Text style={styles.labelText}>{isEn ? 'LOADING' : 'ĐANG TẢI'}</Text>
        <View style={styles.dotsRow}>
          <Animated.View style={[styles.dot, { opacity: dot1 }]} />
          <Animated.View style={[styles.dot, { opacity: dot2 }]} />
          <Animated.View style={[styles.dot, { opacity: dot3 }]} />
        </View>
      </View>

      <View style={styles.barTrack}>
        <Animated.View
          style={[styles.barThumb, { transform: [{ translateX: barTranslateX }] }]}
        />
      </View>

      <Text style={styles.subtitle}>
        {isEn ? 'RESQ-AI · EMERGENCY RESCUE DISPATCH' : 'RESQ-AI · ĐIỀU PHỐI CỨU HỘ KHẨN CẤP'}
      </Text>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  spriteViewport: {
    width: FRAME_W,
    height: FRAME_H,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  spriteImage: {
    width: FRAME_W * COLS,
    height: FRAME_H * ROWS,
  },
  labelRow: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  labelText: {
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: 3.2,
    color: '#B91C1C',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#DC2626',
  },
  barTrack: {
    marginTop: 14,
    width: 156,
    height: 3,
    borderRadius: 999,
    backgroundColor: '#FEE2E2',
    overflow: 'hidden',
  },
  barThumb: {
    width: 72,
    height: 3,
    borderRadius: 999,
    backgroundColor: '#DC2626',
  },
  subtitle: {
    marginTop: 12,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: '#64748B',
    textAlign: 'center',
  },
});
