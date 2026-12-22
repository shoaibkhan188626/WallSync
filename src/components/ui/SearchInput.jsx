import React, { useState } from 'react';
import { View, TextInput, Pressable, StyleSheet } from 'react-native';
import { Search, X } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { MAX_QUERY_LENGTH } from '../../utils/apiContract';

export function SearchInput({
  value,
  onChangeText,
  onClear,
  onSubmitEditing,
  placeholder = 'Search wallpapers...',
  autoFocus = false,
  editable = true,
  onPress,
  style,
  ...rest
}) {
  const { theme, isDark } = useTheme();
  const [isFocused, setIsFocused] = useState(false);

  const handleClear = () => {
    if (onClear) {
      onClear();
    } else if (onChangeText) {
      onChangeText('');
    }
  };

  const containerBg = isDark ? (isFocused ? '#2C2C2C' : '#1E1E1E') : '#FFFFFF';

  const iconWellBg = isFocused
    ? isDark
      ? 'rgba(183, 200, 255, 0.16)'
      : 'rgba(82, 108, 168, 0.12)'
    : isDark
    ? 'rgba(255, 255, 255, 0.06)'
    : '#ECEFF4';

  const containerStyle = [
    styles.container,
    {
      backgroundColor: containerBg,
      borderColor: isFocused ? theme.colors.primary : theme.colors.glassBorder,
      borderRadius: theme.radius.full,
    },
    theme.shadows.sm,
    style,
  ];

  const inner = (
    <>
      <View
        style={[
          styles.iconWell,
          {
            backgroundColor: iconWellBg,
            borderRadius: theme.radius.full,
          },
        ]}
      >
        <Search
          size={16}
          color={isFocused ? theme.colors.primary : theme.colors.textSecondary}
          strokeWidth={2.2}
        />
      </View>

      <TextInput
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmitEditing}
        placeholder={placeholder}
        accessibilityLabel={placeholder}
        accessibilityRole="search"
        placeholderTextColor={theme.colors.textMuted}
        autoFocus={autoFocus}
        editable={editable && !onPress}
        pointerEvents={onPress ? 'none' : 'auto'}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={MAX_QUERY_LENGTH}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        style={[
          styles.input,
          {
            color: theme.colors.text,
            fontSize: theme.typography.sizes.sm,
          },
        ]}
        {...rest}
      />

      {Boolean(value) && editable && !onPress && (
        <Pressable
          onPress={handleClear}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          style={[
            styles.clearButton,
            {
              backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#ECEFF4',
              borderRadius: theme.radius.full,
            },
          ]}
        >
          <X size={13} color={theme.colors.textSecondary} strokeWidth={2.4} />
        </Pressable>
      )}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [containerStyle, pressed && styles.pressed]}
      >
        {inner}
      </Pressable>
    );
  }

  return <View style={containerStyle}>{inner}</View>;
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 50,
    borderWidth: 1,
    paddingLeft: 8,
    paddingRight: 10,
    overflow: 'hidden',
  },
  iconWell: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    marginLeft: 10,
    paddingVertical: 0,
    includeFontPadding: false,
  },
  clearButton: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  pressed: {
    opacity: 0.88,
    transform: [{ scale: 0.99 }],
  },
});
