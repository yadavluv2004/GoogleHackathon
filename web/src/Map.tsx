import { useEffect, type CSSProperties } from 'react'
import { APIProvider, Map, Marker, useApiLoadingStatus, useMap } from '@vis.gl/react-google-maps'
import { bounds, center, colors, type Point, type State } from './api'

type Props = { state: State; pick: (point: Point) => void; editing?: Point; mapsKey: string }
const xy = (p: Point) => ({
  left: ((p.lng - bounds.west) / (bounds.east - bounds.west)) * 100 + '%',
  top: ((bounds.north - p.lat) / (bounds.north - bounds.south)) * 100 + '%',
})
const inside = (p: Point) => p.lat >= bounds.south && p.lat <= bounds.north && p.lng >= bounds.west && p.lng <= bounds.east

function Schematic({ state, pick, editing }: Omit<Props, 'mapsKey'>) {
  const operator = editing || state.position
  return <div className="schematic" role="group" aria-label="Connaught Place schematic map"
    onClick={event => {
      const rect = event.currentTarget.getBoundingClientRect()
      pick({
        lat: bounds.north - (event.clientY - rect.top) / rect.height * (bounds.north - bounds.south),
        lng: bounds.west + (event.clientX - rect.left) / rect.width * (bounds.east - bounds.west),
      })
    }}>
    <div className="map-park" /><div className="map-ring outer" /><div className="map-ring inner" />
    {[0, 36, 72, 108, 144].map(angle => <div className="map-road" key={angle} style={{ transform: 'translate(-50%,-50%) rotate(' + angle + 'deg)' }} />)}
    <span className="map-caption">CONNAUGHT PLACE</span>
    <button className="outside-pin" style={xy(center)} type="button" aria-label="Place outside all zones"
      onClick={event => { event.stopPropagation(); pick(center) }}>+</button>
    {state.zones.map((zone, index) => <div className="map-node" key={zone.id}
      style={{ ...xy(zone), '--marker': colors[index] } as CSSProperties}>
      <div className="zone-radius" style={{ width: zone.radius / 10 + 'cqw', height: zone.radius / 10 + 'cqh' }} />
      {zone.actionRadius > 0 && <div className="action-radius" style={{ width: zone.actionRadius / 10 + 'cqw', height: zone.actionRadius / 10 + 'cqh' }} />}
      <button type="button" aria-label={'Place at ' + zone.name} className={state.zone === zone.id ? 'pin active' : 'pin'}
        onClick={event => { event.stopPropagation(); pick(zone) }}>{index + 1}</button>
      <span className="map-label">{zone.id}</span>
    </div>)}
    {inside(operator) && <span className="operator" title={editing ? 'Draft center' : 'Field operator'} style={xy(operator)} />}
    <span className="map-credit">Schematic · New Delhi</span>
  </div>
}

function MapCircles({ state }: { state: State }) {
  const map = useMap()
  useEffect(() => {
    if (!map) return
    const overlays: (google.maps.Circle | google.maps.Rectangle)[] = state.zones.flatMap((zone, i) =>
      [zone.radius, zone.actionRadius].filter(Boolean).map((radius, j) => new google.maps.Circle({
        map, center: zone, radius, clickable: false, fillColor: colors[i], strokeColor: colors[i],
        fillOpacity: j ? .21 : .10, strokeOpacity: .66, strokeWeight: j ? 2 : 1,
      })))
    overlays.push(new google.maps.Rectangle({
      map, bounds, clickable: false, fillOpacity: 0, strokeOpacity: .55, strokeWeight: 1,
    }))
    return () => overlays.forEach(overlay => overlay.setMap(null))
  }, [map, state.zones])
  return null
}

function GoogleSurface(props: Omit<Props, 'mapsKey'>) {
  const status = useApiLoadingStatus()
  const { state, pick, editing } = props
  if (status !== 'LOADED') return <Schematic {...props} />
  return <Map className="google-surface" defaultCenter={center} defaultZoom={15}
    disableDefaultUI zoomControl gestureHandling="cooperative"
    onClick={event => { if (event.detail.latLng) pick(event.detail.latLng) }}>
    <MapCircles state={state} />
    {state.zones.map((zone, index) => <Marker key={zone.id} position={zone}
      label={String(index + 1)} title={zone.name} onClick={() => pick(zone)} />)}
    <Marker position={editing || state.position} title={editing ? 'Draft center' : 'Field operator'}
      icon={{ path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: '#126cf4', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 }} />
  </Map>
}

export function LocationMap({ mapsKey, ...props }: Props) {
  if (!mapsKey) return <Schematic {...props} />
  return <APIProvider apiKey={mapsKey}><GoogleSurface {...props} /></APIProvider>
}
