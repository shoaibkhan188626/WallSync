import { StyleSheet } from 'react-native';

// Shared styles for the Wallpaper Details screen and its extracted
// components (viewer/HUD/sheets). Kept in one place so the split
// components render pixel-identically to the pre-split screen.
export const detailsStyles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  topLeftActions: {
    alignItems: 'flex-start',
    gap: 10,
  },
  topRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  hdPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(9, 11, 16, 0.56)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  // Filled = the distinct full-resolution original is on screen.
  hdPillLoaded: {
    backgroundColor: '#F4F5F8',
    borderColor: '#F4F5F8',
  },
  infoScroll: {
    maxHeight: 520,
  },
  positionPillText: {
    fontSize: 12,
  },
  heartBurst: {
    position: 'absolute',
    top: '38%',
    alignSelf: 'center',
    zIndex: 20,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  colorSwatch: {
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: 1,
    marginRight: 8,
  },
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    backgroundColor: 'rgba(9, 11, 16, 0.88)',
  },
  zoomHint: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 25,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    backgroundColor: 'rgba(9, 11, 16, 0.72)',
  },
  hintButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  darkGlassBtn: {
    backgroundColor: 'rgba(9, 11, 16, 0.56)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  bottomSheetWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  sheetScroll: {
    flexGrow: 1,
    justifyContent: 'flex-end',
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  primaryAction: {
    flex: 1,
  },
  secondaryAction: {
    flex: 1.1,
  },
  customizeAction: {
    flex: 1.25,
  },
  // size="sm" buttons with tighter horizontal padding so all three
  // labels fit one compact row on narrow phones.
  compactAction: {
    paddingHorizontal: 6,
  },
  studioBackdrop: {
    justifyContent: 'flex-end',
    paddingBottom: 16,
  },
  infoGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  infoItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  licenceItem: {
    flex: 1.4,
  },
  infoItemText: {
    flex: 1,
    marginLeft: 6,
  },
  pressedDim: { opacity: 0.7 },
  sheetTitle: { marginTop: 2 },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  applySheet: {
    width: '100%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  targetOption: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  targetPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.99 }],
  },
  targetIconWrap: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
