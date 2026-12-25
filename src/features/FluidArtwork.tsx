import { BackgroundRender, MeshGradientRenderer } from '@applemusic-like-lyrics/react'
import { useState } from 'react'
import { usePlayer } from '../player'

export default function FluidArtwork() {
  const track = usePlayer((s) => s.tracks[s.index])
  const playing = usePlayer((s) => s.playing)
  const [image, setImage] = useState<HTMLImageElement>()
  const [failed, setFailed] = useState(false)
  const mid = track.album.mid
  const src =
    track.local || track.source === 'netease' ? track.album.cover : mid && `/artwork/${encodeURIComponent(mid)}`
  if (!src || failed || !MeshGradientRenderer.isSupported())
    return (
      <div className="ambient" aria-hidden="true">
        <img src={track.album.cover} alt="" />
      </div>
    )
  return (
    <div className="fluid-artwork" aria-hidden="true">
      <img
        hidden
        crossOrigin="anonymous"
        src={src}
        alt=""
        onLoad={(event) => setImage(event.currentTarget)}
        onError={() => setFailed(true)}
      />
      {image && <BackgroundRender album={image} fps={24} staticMode={!playing} />}
    </div>
  )
}
