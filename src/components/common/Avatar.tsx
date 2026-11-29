import React, { useEffect, useState } from 'react';
import { View, Text, Image, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { User } from 'lucide-react-native';

interface AvatarProps {
  url?: string | null;
  name?: string | null;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

const normalizeAvatarUrl = (url?: string | null): string | null => {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  // Android release APKs block cleartext http:// images by default.
  if (trimmed.startsWith('http://')) {
    return `https://${trimmed.slice('http://'.length)}`;
  }
  return trimmed;
};

export const Avatar: React.FC<AvatarProps> = ({
  url,
  name,
  size = 40,
  style,
}) => {
  const normalizedUrl = normalizeAvatarUrl(url);
  const [hasError, setHasError] = useState(false);

  // Reset error state whenever the image URL changes so a newly picked photo renders.
  useEffect(() => {
    setHasError(false);
  }, [normalizedUrl]);

  const px = Math.max(1, Math.round(size));
  const radius = Math.round(px / 2);

  // Fallback: Initials from user's full name or email
  const initial = (name || '').trim().charAt(0).toUpperCase();
  const hasInitial = Boolean(initial && /^[A-Z0-9À-Ỹ]$/i.test(initial));

  const renderFallback = () =>
    hasInitial ? (
      <Text
        style={[
          styles.initialText,
          {
            fontSize: Math.round(px * 0.44),
          },
        ]}
      >
        {initial}
      </Text>
    ) : (
      <User size={Math.round(px * 0.52)} color="#94A3B8" />
    );

  if (normalizedUrl && !hasError) {
    return (
      <View
        style={[
          styles.imageContainer,
          hasInitial ? styles.imageFallbackInitial : styles.imageFallbackPlaceholder,
          {
            width: px,
            height: px,
            borderRadius: radius,
          },
          style,
        ]}
      >
        {renderFallback()}
        {/* Android Fabric/Fresco can render a blank circle when borderRadius is set directly on <Image>; clip via wrapper View instead. */}
        <Image
          key={normalizedUrl}
          source={{ uri: normalizedUrl }}
          resizeMode="cover"
          onError={() => setHasError(true)}
          style={styles.imageFill}
        />
      </View>
    );
  }

  if (hasInitial) {
    return (
      <View
        style={[
          styles.initialContainer,
          {
            width: px,
            height: px,
            borderRadius: radius,
          },
          style,
        ]}
      >
        <Text
          style={[
            styles.initialText,
            {
              fontSize: Math.round(px * 0.44),
            },
          ]}
        >
          {initial}
        </Text>
      </View>
    );
  }

  // Fallback: Standard User placeholder
  return (
    <View
      style={[
        styles.placeholderContainer,
        {
          width: px,
          height: px,
          borderRadius: radius,
        },
        style,
      ]}
    >
      <User size={Math.round(px * 0.52)} color="#94A3B8" />
    </View>
  );
};

const styles = StyleSheet.create({
  imageContainer: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageFallbackInitial: {
    backgroundColor: '#DC2626',
  },
  imageFallbackPlaceholder: {
    backgroundColor: '#F1F5F9',
  },
  imageFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  initialContainer: {
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    elevation: 2,
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
  },
  initialText: {
    color: '#FFFFFF',
    fontWeight: '800',
    textAlign: 'center',
  },
  placeholderContainer: {
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
  },
});
