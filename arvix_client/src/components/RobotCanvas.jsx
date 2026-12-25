import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const MODEL_URL = '/models/vault+robo.glb'

const HIDDEN_NODE_NAMES = new Set([
  'Cube',
  'Poses__L_Eye',
  'Poses__R_Eye',
  'Close',
  'Happy',
  'Love',
  'semi_happy',
  'Close_2',
  'Happy_2',
  'Love_2',
  'semi_happy_2',
])

function RobotCanvas({ className = '' }) {
  const containerRef = useRef(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined

    const scene = new THREE.Scene()
    const width = container.clientWidth || 300
    const height = container.clientHeight || 300

    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 100)
    camera.position.set(0, 0.15, 6.2)

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.0
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    container.appendChild(renderer.domElement)

    // Balanced studio lighting so pearl-white body has crisp 3D depth on white background
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x94a3b8, 0.95)
    scene.add(hemiLight)

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.9)
    keyLight.position.set(4, 7, 5)
    keyLight.castShadow = true
    keyLight.shadow.mapSize.width = 1024
    keyLight.shadow.mapSize.height = 1024
    keyLight.shadow.camera.near = 1
    keyLight.shadow.camera.far = 20
    keyLight.shadow.camera.left = -3
    keyLight.shadow.camera.right = 3
    keyLight.shadow.camera.top = 3
    keyLight.shadow.camera.bottom = -3
    keyLight.shadow.radius = 6
    keyLight.shadow.bias = -0.0005
    scene.add(keyLight)

    // Cool rim light from behind-left to carve the robot silhouette out of white
    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.15)
    rimLight.position.set(-4.5, 3.5, -3.5)
    scene.add(rimLight)

    // Soft side fill from right-bottom
    const fillLight = new THREE.DirectionalLight(0xcbd5e1, 0.75)
    fillLight.position.set(3, -1, 4)
    scene.add(fillLight)

    const rootGroup = new THREE.Group()
    scene.add(rootGroup)

    // Cursor tracking targets (normalized -1..1 relative to canvas center)
    const target = { x: 0, y: 0 }
    const current = { x: 0, y: 0 }

    let headBone = null
    const baseHeadRot = { x: 0, y: 0 }
    const eyeGroup = new THREE.Group()
    const baseEyeGroupPos = new THREE.Vector3()
    let eyesAttached = false

    const handlePointerMove = (e) => {
      const rect = container.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const nx = (e.clientX - cx) / Math.max(window.innerWidth * 0.42, 200)
      const ny = (e.clientY - cy) / Math.max(window.innerHeight * 0.42, 200)
      target.x = THREE.MathUtils.clamp(nx, -1, 1)
      target.y = THREE.MathUtils.clamp(ny, -1, 1)
    }

    const handlePointerLeave = () => {
      target.x = 0
      target.y = 0
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    document.addEventListener('pointerleave', handlePointerLeave)

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const w = entry.contentRect.width || 1
      const h = entry.contentRect.height || 1
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    })
    resizeObserver.observe(container)

    let disposed = false
    let modelScene = null

    const loader = new GLTFLoader()
    loader.load(
      MODEL_URL,
      (gltf) => {
        if (disposed) return
        modelScene = gltf.scene

        const origEyeMeshes = []

        modelScene.traverse((obj) => {
          if (HIDDEN_NODE_NAMES.has(obj.name)) {
            obj.visible = false
            return
          }

          if (obj.isBone && obj.name === 'Head_2') {
            headBone = obj
            baseHeadRot.x = obj.rotation.x
            baseHeadRot.y = obj.rotation.y
          }

          if (!obj.isMesh) return

          // Collect original skinned eyes so we can replace them with crisp Head_2-local meshes
          if (obj.name === 'L_Eye' || obj.name === 'R_Eye') {
            origEyeMeshes.push(obj)
            return
          }

          // Enable shadows on robot body parts
          if (obj.name !== 'visor') {
            obj.castShadow = true
            obj.receiveShadow = true
          }

          if (!obj.material) return

          // Fix blown-out white emissive on body so it has clean 3D shading and pops off white
          if (obj.material.name === 'body') {
            const bodyMat = new THREE.MeshStandardMaterial({
              color: 0xe2e8f0,
              roughness: 0.32,
              metalness: 0.16,
              emissive: 0x000000,
              emissiveIntensity: 0,
            })
            obj.material = bodyMat
          }

          // Dark sleek screen behind eyes
          if (obj.name === 'Base') {
            const baseMat = new THREE.MeshStandardMaterial({
              color: 0x0f172a,
              roughness: 0.45,
              metalness: 0.3,
            })
            obj.material = baseMat
          }

          // Glossy tinted visor glass so eyes shine brightly through
          if (obj.name === 'visor') {
            const visorMat = new THREE.MeshPhysicalMaterial({
              color: 0x0b1220,
              roughness: 0.12,
              metalness: 0.15,
              clearcoat: 1.0,
              clearcoatRoughness: 0.08,
              transparent: true,
              opacity: 0.58,
              depthWrite: false,
            })
            obj.material = visorMat
            obj.renderOrder = 3
          }
        })

        // Frame using Armature bounds (excluding hidden Cube)
        const armature = modelScene.getObjectByName('Armature') || modelScene
        modelScene.updateMatrixWorld(true)

        // Rebuild L_Eye and R_Eye as clean non-skinned meshes parented directly to Head_2.
        // This guarantees the ENTIRE eye (no stuck middle part) moves smoothly inside the visor
        // in perfect sync with Head_2 rotation.
        if (headBone && origEyeMeshes.length > 0) {
          const headWorldInv = new THREE.Matrix4().copy(headBone.matrixWorld).invert()
          const eyeMat = new THREE.MeshBasicMaterial({
            color: 0x22d3ee,
            toneMapped: false,
          })

          for (const orig of origEyeMeshes) {
            const geom = orig.geometry.clone()
            // Convert geometry from mesh world space into Head_2 local space
            geom.applyMatrix4(orig.matrixWorld)
            geom.applyMatrix4(headWorldInv)
            // Nudge slightly forward so eyes sit cleanly in front of the dark Base screen
            geom.translate(0, 0, 0.05)

            const eyeMesh = new THREE.Mesh(geom, eyeMat)
            eyeMesh.name = `${orig.name}_tracker`
            eyeMesh.renderOrder = 2
            eyeGroup.add(eyeMesh)

            // Hide original skinned eye mesh completely
            orig.visible = false
          }

          baseEyeGroupPos.copy(eyeGroup.position)
          headBone.add(eyeGroup)
          eyesAttached = true
        }

        const box = new THREE.Box3().setFromObject(armature)
        const size = new THREE.Vector3()
        const center = new THREE.Vector3()
        box.getSize(size)
        box.getCenter(center)

        const maxDim = Math.max(size.x, size.y, size.z) || 1
        const scale = 3.15 / maxDim
        modelScene.scale.setScalar(scale)
        modelScene.position.set(-center.x * scale, -center.y * scale + 0.12, -center.z * scale)

        rootGroup.add(modelScene)
      },
      undefined,
      (error) => {
        console.error('Failed to load robot GLB:', error)
      },
    )

    let frameId = 0
    const clock = new THREE.Clock()

    const animate = () => {
      frameId = requestAnimationFrame(animate)
      const elapsed = clock.getElapsedTime()

      // Smoothly interpolate toward cursor
      current.x = THREE.MathUtils.lerp(current.x, target.x, 0.12)
      current.y = THREE.MathUtils.lerp(current.y, target.y, 0.12)

      // Subtle floating idle animation
      const bob = Math.sin(elapsed * 2.0) * 0.06
      rootGroup.position.y = bob

      // Gently turn head toward cursor
      if (headBone) {
        headBone.rotation.y = baseHeadRot.y + current.x * 0.28
        headBone.rotation.x = baseHeadRot.x + current.y * 0.16
      }

      // Move the entire eye group smoothly inside the visor toward the cursor
      if (eyesAttached) {
        eyeGroup.position.x = baseEyeGroupPos.x + current.x * 0.22
        eyeGroup.position.y = baseEyeGroupPos.y - current.y * 0.15
      }

      renderer.render(scene, camera)
    }
    animate()

    return () => {
      disposed = true
      cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      window.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('pointerleave', handlePointerLeave)
      if (modelScene) {
        modelScene.traverse((obj) => {
          if (obj.geometry) obj.geometry.dispose()
          if (obj.material) {
            if (Array.isArray(obj.material)) {
              obj.material.forEach((m) => m.dispose())
            } else {
              obj.material.dispose()
            }
          }
        })
      }
      renderer.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
  }, [])

  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      {/* Soft ambient pedestal glow so the robot pops cleanly off the white background */}
      <div
        className="pointer-events-none absolute inset-6 rounded-full bg-gradient-to-b from-sky-100/80 via-slate-100/60 to-transparent blur-2xl"
        aria-hidden="true"
      />
      <div
        ref={containerRef}
        className="relative h-72 w-72 select-none sm:h-80 sm:w-80"
        aria-label="Interactive Arvix robot"
      />
    </div>
  )
}

export default RobotCanvas
