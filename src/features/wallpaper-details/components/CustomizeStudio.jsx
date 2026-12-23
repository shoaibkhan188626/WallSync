import React from 'react';
import { View, Modal } from 'react-native';
import { X, RotateCcw } from 'lucide-react-native';
import {
  GlassCard,
  IconButton,
  AppButton,
  AppText,
  SliderControl,
} from '../../../components';
import {
  DEFAULT_EDITS,
  describeEdits,
} from '../../../utils/customization';
import { detailsStyles as styles } from './detailsStyles';
import { useReducedMotion } from '../../../hooks/useReducedMotion';

/** Customization studio sheet: dim/vignette/contrast/blur sliders.
 */
export function CustomizeStudio({
  studioVisible,
  setStudioVisible,
  theme,
  edits,
  updateEdit,
  setEdits,
}) {
  const reducedMotion = useReducedMotion();
  return (
    <Modal
      visible={studioVisible}
      transparent
      animationType={reducedMotion ? 'none' : 'slide'}
      onRequestClose={() => setStudioVisible(false)}
    >
      <View
        style={[
          styles.modalBackdrop,
          styles.studioBackdrop,
          { backgroundColor: theme.colors.overlay },
        ]}
      >
        <GlassCard
          variant="surface"
          padding="lg"
          radius="xl"
          elevated
          style={styles.applySheet}
        >
          <View style={styles.sheetHeader}>
            <View>
              <AppText variant="label" color="primary">
                CUSTOMIZATION STUDIO
              </AppText>
              <AppText variant="heading" style={{ marginTop: 2 }}>
                {describeEdits(edits)}
              </AppText>
            </View>
            <IconButton
              icon={<X size={18} color={theme.colors.text} />}
              size="sm"
              accessibilityLabel="Close customization studio"
              onPress={() => setStudioVisible(false)}
            />
          </View>

          <SliderControl
            label="Dim"
            value={edits.dim}
            min={0}
            max={0.85}
            step={0.01}
            formatValue={v => `${Math.round(v * 100)}%`}
            onChange={v => updateEdit('dim', v)}
          />
          <SliderControl
            label="Vignette"
            value={edits.vignette}
            min={0}
            max={0.85}
            step={0.01}
            formatValue={v => `${Math.round(v * 100)}%`}
            onChange={v => updateEdit('vignette', v)}
          />
          <SliderControl
            label="Contrast"
            value={edits.contrast}
            min={0.5}
            max={1.5}
            step={0.01}
            formatValue={v => `${Math.round(v * 100)}%`}
            onChange={v => updateEdit('contrast', v)}
          />
          <SliderControl
            label="Blur"
            value={edits.blur}
            min={0}
            max={25}
            step={0.5}
            formatValue={v => `${Math.round(v)}`}
            onChange={v => updateEdit('blur', v)}
          />

          <AppText
            variant="caption"
            color="textSecondary"
            style={{ marginTop: theme.spacing.md }}
          >
            Framing: close the studio and pinch / pan the wallpaper, then
            Apply or Download. Preview is approximate; the saved render is
            exact and non-destructive.
          </AppText>

          <View
            style={[
              styles.actionRow,
              { marginTop: theme.spacing.md, gap: theme.spacing.sm },
            ]}
          >
            <AppButton
              title="Reset"
              variant="glass"
              leftIcon={<RotateCcw size={16} color={theme.colors.text} />}
              onPress={() => setEdits(DEFAULT_EDITS)}
              style={styles.secondaryAction}
            />
            <AppButton
              title="Done"
              variant="primary"
              onPress={() => setStudioVisible(false)}
              style={styles.primaryAction}
            />
          </View>
        </GlassCard>
      </View>
    </Modal>
  );
}
