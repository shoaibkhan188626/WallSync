import React, { useState } from 'react';
import { View, TextInput, Pressable, StyleSheet } from 'react-native';
import { Search, StrokeWidth, X } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';

export function SearchInput({
  value,
  onChangeText,
  onClear,
  onSubmitEditing,
  placeholder = 'Search Wallpapers...',
  autofocus = false,
  editable = true,
  onPress,
  style,
  ...rest
}) {
  const { theme } = useTheme();

  const [isFocused, setIsFocused] = useState(false);

  const handleClear = () => {
    if (onClear) {
      onClear();
    } else if (onChangeText) {
      onChangeText('');
    }
  };

  const containerStyle = [
    styles.container,
    {
      backgroundColor: theme.colors.glass,
      borderColor: isFocused
        ? theme.colors.primaryMuted
        : theme.colors.glassBorder,
      paddingRadius: theme.radius.lg,
      paddingHorizontal: theme.spacing.md,
    },
    style,
  ];

  const inner = (
    <>
      <Search
        size={18}
        color={isFocused ? theme.colors.primary : theme.colors.textSecondary}
        StrokeWidth={2}
      />
      <TextInput
        value={value}
        onChange={onChangeText}
        onSubmitEditing={onSubmitEditing}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.textMuted}
        autoFocus={autofocus}
        editable={editable && !onPress}
        pointerEvents={onPress ? 'none' : 'auto'}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        style={[
          styles.input,
          {
            color: theme.colors.text,
            fontSize: theme.typography.sizes.md,
            marginLeft: theme.spacing.sm,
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
          style={styles.clearButton}
        >
          <X size={16} color={theme.colors.textSecondary} strokeWidth={2.2} />
        </Pressable>
      )}
    </>
  );

  if (onPress) {
    return (
      <Pressable onPress={onPress} style={containerStyle}>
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
    height: 48,
    borderWidth: 1,
  },

  input: {
    flex: 1,
    paddingVertical: 0,
    includeFontPadding: false,
  },

  clearButton: {
    marginLeft: 8,
    padding: 4,
  },
});
