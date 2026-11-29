import React, {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  View,
  Text,
  StyleSheet,
  PanResponder,
  TouchableOpacity,
  GestureResponderEvent,
  LayoutChangeEvent,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { PenTool, RotateCcw, CheckCircle2 } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { scale, verticalScale, moderateScale } from 'react-native-size-matters';
import { rasterizeSignaturePathsToPngDataUrl } from '../../utils/signaturePng';

export interface DigitalSignaturePadRef {
  capturePngDataUrl: () => Promise<string | null>;
  clear: () => void;
}

export interface DigitalSignaturePadProps {
  title?: string;
  placeholder?: string;
  onSignatureChange?: (hasSignature: boolean, svgString: string, pngDataUrl?: string) => void;
  onDrawingChange?: (isDrawing: boolean) => void;
  strokeColor?: string;
  strokeWidth?: number;
  height?: number;
}

export const DigitalSignaturePad = forwardRef<DigitalSignaturePadRef, DigitalSignaturePadProps>(
  (
    {
      title,
      placeholder,
      onSignatureChange,
      onDrawingChange,
      strokeColor = '#0F172A',
      strokeWidth = 2.5,
      height = verticalScale(130),
    },
    ref
  ) => {
    const { i18n } = useTranslation();
    const isEn = !i18n.language?.startsWith('vi');
    const displayTitle =
      title ||
      (isEn
        ? 'SCENE COMMANDER / HANDOVER DIGITAL SIGNATURE'
        : 'CHỮ KÝ SỐ CỦA CHỈ HUY HIỆN TRƯỜNG / NGƯỜI BÀN GIAO');
    const displayPlaceholder =
      placeholder || (isEn ? 'Sign directly here with your finger' : 'Ký trực tiếp bằng ngón tay vào đây');

    const [strokes, setStrokes] = useState<string[]>([]);
    const [currentPath, setCurrentPath] = useState<string>('');
    const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
      width: 320,
      height,
    });

    const svgRef = useRef<any>(null);
    const currentPathRef = useRef<string>('');
    const strokesRef = useRef<string[]>([]);
    const canvasSizeRef = useRef<{ width: number; height: number }>({ width: 320, height });
    const onSignatureChangeRef = useRef(onSignatureChange);
    const onDrawingChangeRef = useRef(onDrawingChange);

    onSignatureChangeRef.current = onSignatureChange;
    onDrawingChangeRef.current = onDrawingChange;
    strokesRef.current = strokes;

    const capturePngDataUrl = useCallback(async (): Promise<string | null> => {
      const allPaths = [
        ...strokesRef.current,
        ...(currentPathRef.current ? [currentPathRef.current] : []),
      ].filter(Boolean);
      if (allPaths.length === 0) return null;

      const joinedPaths = allPaths.join(' ');
      const { width: w, height: h } = canvasSizeRef.current;

      const nativeDataUrl = await new Promise<string | null>((resolve) => {
        if (!svgRef.current || typeof svgRef.current.toDataURL !== 'function') {
          resolve(null);
          return;
        }
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, 1200);

        try {
          svgRef.current.toDataURL((rawBase64: string) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const clean = String(rawBase64 || '')
              .replace(/^data:image\/\w+;base64,/i, '')
              .replace(/\s+/g, '');
            if (clean.length > 50) {
              resolve(`data:image/png;base64,${clean}`);
            } else {
              resolve(null);
            }
          });
        } catch {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        }
      });

      if (nativeDataUrl) return nativeDataUrl;

      // Fallback pure-JS rasterizer so user's exact drawn signature is still converted to PNG
      return rasterizeSignaturePathsToPngDataUrl(joinedPaths, w, h);
    }, []);

    const handleClear = useCallback(() => {
      strokesRef.current = [];
      setStrokes([]);
      currentPathRef.current = '';
      setCurrentPath('');
      onSignatureChangeRef.current?.(false, '', '');
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        capturePngDataUrl,
        clear: handleClear,
      }),
      [capturePngDataUrl, handleClear]
    );

    const finalizeStroke = useCallback(() => {
      onDrawingChangeRef.current?.(false);
      if (!currentPathRef.current) return;

      const updated = [...strokesRef.current, currentPathRef.current];
      strokesRef.current = updated;
      setStrokes(updated);
      currentPathRef.current = '';
      setCurrentPath('');

      const pathStr = updated.join(' ');
      onSignatureChangeRef.current?.(true, pathStr);

      // Capture PNG once native <Svg> paints the finalized stroke
      setTimeout(() => {
        if (strokesRef.current.length === 0) return;
        capturePngDataUrl()
          .then((pngUrl) => {
            if (pngUrl && strokesRef.current.length > 0) {
              onSignatureChangeRef.current?.(true, strokesRef.current.join(' '), pngUrl);
            }
          })
          .catch(() => { });
      }, 60);
    }, [capturePngDataUrl]);

    const panResponder = useMemo(
      () =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          onStartShouldSetPanResponderCapture: () => true,
          onMoveShouldSetPanResponder: () => true,
          onMoveShouldSetPanResponderCapture: () => true,

          onPanResponderGrant: (evt: GestureResponderEvent) => {
            onDrawingChangeRef.current?.(true);
            const { locationX, locationY } = evt.nativeEvent;
            // Include an immediate tiny segment so tap dots are captured
            const startPt = `M ${locationX.toFixed(1)} ${locationY.toFixed(1)} L ${(locationX + 0.1).toFixed(1)} ${(locationY + 0.1).toFixed(1)}`;
            currentPathRef.current = startPt;
            setCurrentPath(startPt);
          },

          onPanResponderMove: (evt: GestureResponderEvent) => {
            const { locationX, locationY } = evt.nativeEvent;
            const nextPt = `${currentPathRef.current} L ${locationX.toFixed(1)} ${locationY.toFixed(1)}`;
            currentPathRef.current = nextPt;
            setCurrentPath(nextPt);
          },

          onPanResponderRelease: finalizeStroke,
          onPanResponderTerminate: finalizeStroke,
        }),
      [finalizeStroke]
    );

    const handleCanvasLayout = (e: LayoutChangeEvent) => {
      const { width: w, height: h } = e.nativeEvent.layout;
      if (w > 0 && h > 0) {
        canvasSizeRef.current = { width: w, height: h };
        setCanvasSize({ width: w, height: h });
      }
    };

    const hasSignature = strokes.length > 0 || !!currentPath;

    return (
      <View style={styles.container}>
        {/* Header Row */}
        <View style={styles.headerRow}>
          <View style={styles.titleGroup}>
            <PenTool size={moderateScale(15)} color="#DC2626" />
            <Text style={styles.titleText}>{displayTitle}</Text>
          </View>

          {hasSignature && (
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.clearBtn}
              onPress={handleClear}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <RotateCcw size={moderateScale(12)} color="#DC2626" />
              <Text style={styles.clearBtnText}>{isEn ? 'Clear' : 'Ký lại'}</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Signature Canvas Box */}
        <View
          style={[styles.canvasBox, { height }]}
          onLayout={handleCanvasLayout}
          {...panResponder.panHandlers}
        >
          <Svg
            ref={svgRef}
            width={canvasSize.width}
            height={canvasSize.height}
            viewBox={`0 0 ${canvasSize.width} ${canvasSize.height}`}
            style={StyleSheet.absoluteFill}
          >
            <Rect
              x="0"
              y="0"
              width={canvasSize.width}
              height={canvasSize.height}
              fill="#FFFFFF"
            />
            {strokes.map((d, index) => (
              <Path
                key={`stroke-${index}`}
                d={d}
                stroke={strokeColor}
                strokeWidth={strokeWidth}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            {currentPath ? (
              <Path
                d={currentPath}
                stroke={strokeColor}
                strokeWidth={strokeWidth}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </Svg>

          {!hasSignature && (
            <View style={styles.placeholderContainer} pointerEvents="none">
              <Text style={styles.placeholderText}>{displayPlaceholder}</Text>
            </View>
          )}

          {hasSignature && (
            <View style={styles.signedBadge} pointerEvents="none">
              <CheckCircle2 size={moderateScale(12)} color="#059669" />
              <Text style={styles.signedBadgeText}>{isEn ? 'SIGNED' : 'ĐÃ KÝ SỐ'}</Text>
            </View>
          )}
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: '#F8FAFC',
    borderRadius: moderateScale(12),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: scale(12),
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: verticalScale(10),
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(8),
    flex: 1,
  },
  titleText: {
    fontSize: moderateScale(11),
    fontWeight: '800',
    color: '#334155',
    letterSpacing: 0.4,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(4),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(3),
    backgroundColor: '#FEF2F2',
    borderRadius: moderateScale(6),
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  clearBtnText: {
    fontSize: moderateScale(10),
    fontWeight: '700',
    color: '#DC2626',
  },
  canvasBox: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: moderateScale(8),
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    position: 'relative',
  },
  placeholderContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: scale(16),
  },
  placeholderText: {
    fontSize: moderateScale(12),
    color: '#94A3B8',
    fontWeight: '500',
    textAlign: 'center',
  },
  signedBadge: {
    position: 'absolute',
    bottom: verticalScale(6),
    right: scale(8),
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(4),
    backgroundColor: '#ECFDF5',
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(2),
    borderRadius: moderateScale(6),
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  signedBadgeText: {
    fontSize: moderateScale(9),
    fontWeight: '800',
    color: '#059669',
    letterSpacing: 0.5,
  },
});
