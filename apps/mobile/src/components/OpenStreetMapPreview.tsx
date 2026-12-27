import { useMemo, useState } from "react";
import { Image, PanResponder, Pressable, StyleSheet, Text as NativeText, View } from "react-native";

import { colors, radius, shadow, space } from "@/theme/tokens";

const TILE = 256;
const MIN_ZOOM = 11;
const MAX_ZOOM = 17;
const GRID_RADIUS = 2;

function tilePoint(latitude: number, longitude: number, zoom: number) {
  const n = 2 ** zoom;
  const latitudeRadians = (latitude * Math.PI) / 180;
  const x = ((longitude + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latitudeRadians) + 1 / Math.cos(latitudeRadians)) / Math.PI) / 2) * n;
  return { x, y, tx: Math.floor(x), ty: Math.floor(y) };
}

/** Interactive in-app OSM map: pan with one finger and use the zoom controls without leaving AgriTrade. */
export function OpenStreetMapPreview({ latitude, longitude, label, height = 190 }: { latitude: number; longitude: number; label?: string | null; height?: number }) {
  const [width, setWidth] = useState(320);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(13);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const mapHeight = expanded ? Math.max(height, 360) : height;
  const imageHeight = mapHeight - 48;
  const point = useMemo(() => tilePoint(latitude, longitude, zoom), [latitude, longitude, zoom]);
  const tiles = useMemo(() => {
    const items: { x: number; y: number; uri: string }[] = [];
    for (let dx = -GRID_RADIUS; dx <= GRID_RADIUS; dx += 1) {
      for (let dy = -GRID_RADIUS; dy <= GRID_RADIUS; dy += 1) {
        const x = point.tx + dx;
        const y = point.ty + dy;
        items.push({ x: dx, y: dy, uri: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png` });
      }
    }
    return items;
  }, [point, zoom]);
  const responder = useMemo(() => {
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 4 || Math.abs(gesture.dy) > 4,
      onPanResponderMove: (_event, gesture) => setPan({ x: pan.x + gesture.dx, y: pan.y + gesture.dy }),
      onPanResponderRelease: () => undefined,
    });
  }, [pan.x, pan.y]);

  function changeZoom(next: number) {
    setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next)));
    setPan({ x: 0, y: 0 });
  }

  return (
    <View style={[styles.wrap, { height: mapHeight }]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View style={[styles.map, { height: imageHeight }]} {...responder.panHandlers}>
        <View style={[styles.tileLayer, { width, height: imageHeight, transform: [{ translateX: pan.x }, { translateY: pan.y }] }]}>
          {tiles.map((tile) => <Image key={`${tile.x}:${tile.y}`} source={{ uri: tile.uri }} style={{ position: "absolute", width: TILE, height: TILE, left: width / 2 - (point.x - point.tx) * TILE + (tile.x - 1) * TILE, top: imageHeight / 2 - (point.y - point.ty) * TILE + (tile.y - 1) * TILE }} />)}
        </View>
        <View style={styles.pin} pointerEvents="none" />
        <View style={styles.zoomControls}>
          <Pressable style={styles.zoomButton} onPress={() => changeZoom(zoom + 1)} accessibilityLabel="Zoom in"><NativeText style={styles.zoomText}>+</NativeText></Pressable>
          <Pressable style={styles.zoomButton} onPress={() => changeZoom(zoom - 1)} accessibilityLabel="Zoom out"><NativeText style={styles.zoomText}>−</NativeText></Pressable>
        </View>
        <View style={styles.attribution} pointerEvents="none"><NativeText style={styles.attributionText}>© OpenStreetMap contributors</NativeText></View>
      </View>
      <View style={styles.caption}>
        <NativeText numberOfLines={2} style={styles.captionText}>{label ?? "Approximate store location"}</NativeText>
        <Pressable onPress={() => setExpanded((value) => !value)} accessibilityRole="button" accessibilityLabel={expanded ? "Collapse store location map" : "Expand store location map"}>
          <NativeText style={styles.link}>{expanded ? "Close map" : "Open map"}</NativeText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { overflow: "hidden", borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt, ...shadow.sm },
  map: { overflow: "hidden", position: "relative", backgroundColor: "#dcead9" },
  tileLayer: { position: "absolute", left: 0, top: 0 },
  pin: { position: "absolute", left: "50%", top: "50%", width: 18, height: 18, marginLeft: -9, marginTop: -18, borderRadius: 12, backgroundColor: colors.primary, borderWidth: 3, borderColor: "white", shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 3, elevation: 3 },
  zoomControls: { position: "absolute", right: space.sm, top: space.sm, gap: 6 },
  zoomButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: radius.sm, backgroundColor: "#fffffff0", ...shadow.sm },
  zoomText: { color: colors.primaryDark, fontSize: 24, lineHeight: 28, fontWeight: "700" },
  attribution: { position: "absolute", left: 4, bottom: 3, paddingHorizontal: 3, backgroundColor: "#ffffffcc" },
  attributionText: { fontSize: 9, color: "#333" },
  caption: { height: 48, flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm },
  captionText: { flex: 1, color: colors.muted, fontSize: 12 },
  link: { color: colors.primary, fontSize: 12, fontWeight: "700" },
});
