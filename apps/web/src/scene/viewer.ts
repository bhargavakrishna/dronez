import { Color, ImageryLayer, OpenStreetMapImageryProvider, Viewer } from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'

/**
 * Cesium viewer with every Cesium-ion dependency disabled, so the console runs without
 * an access token. Swap the imagery/terrain providers for licensed or offline sources in production.
 */
export function createViewer(container: HTMLElement, imageryUrl: string): Viewer {
  const viewer = new Viewer(container, {
    baseLayer: new ImageryLayer(new OpenStreetMapImageryProvider({ url: imageryUrl })),
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    infoBox: false,
    selectionIndicator: false,
    skyBox: false,
    skyAtmosphere: false,
  })
  // Seen until the street tiles arrive; black reads as a broken map.
  viewer.scene.backgroundColor = Color.fromCssColorString('#3a444f')
  viewer.scene.globe.baseColor = Color.fromCssColorString('#3a444f')
  viewer.scene.globe.depthTestAgainstTerrain = false
  return viewer
}
