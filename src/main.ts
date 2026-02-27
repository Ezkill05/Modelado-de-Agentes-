import "./style.css";
import shaderCode from "./shader.wgsl?raw";
import { Camera } from "./camera";
import { mat4 } from "./math";

if (!navigator.gpu) {
  throw new Error("WebGPU not supported");
}

const canvas = document.querySelector("#gfx-main") as HTMLCanvasElement;
if (!canvas) throw new Error("Canvas #gfx-main not found");

const adapter = await navigator.gpu.requestAdapter();
if (!adapter) throw new Error("No GPU adapter found");

const device = await adapter.requestDevice();

const context = canvas.getContext("webgpu");
if (!context) throw new Error("Could not get WebGPU context");

const format = navigator.gpu.getPreferredCanvasFormat();
let depthTexture: GPUTexture | null = null;

function resize() {
  canvas.width = Math.max(1, Math.floor(window.innerWidth * devicePixelRatio));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * devicePixelRatio));

  context.configure({
    device,
    format,
    alphaMode: "premultiplied",
  });

  depthTexture?.destroy();
  depthTexture = device.createTexture({
    size: [canvas.width, canvas.height],
    format: "depth24plus",
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
  });
}
resize();
window.addEventListener("resize", resize);

/**
  Vertex format: [x, y, z, u, v]
 */
const vertices = new Float32Array([
  // Front (+Z)
  -1, -1,  1, 0, 1,
   1, -1,  1, 1, 1,
   1,  1,  1, 1, 0,
  -1, -1,  1, 0, 1,
   1,  1,  1, 1, 0,
  -1,  1,  1, 0, 0,

  // Back (-Z)
   1, -1, -1, 0, 1,
  -1, -1, -1, 1, 1,
  -1,  1, -1, 1, 0,
   1, -1, -1, 0, 1,
  -1,  1, -1, 1, 0,
   1,  1, -1, 0, 0,

  // Left (-X)
  -1, -1, -1, 0, 1,
  -1, -1,  1, 1, 1,
  -1,  1,  1, 1, 0,
  -1, -1, -1, 0, 1,
  -1,  1,  1, 1, 0,
  -1,  1, -1, 0, 0,

  // Right (+X)
   1, -1,  1, 0, 1,
   1, -1, -1, 1, 1,
   1,  1, -1, 1, 0,
   1, -1,  1, 0, 1,
   1,  1, -1, 1, 0,
   1,  1,  1, 0, 0,

  // Top (+Y)
  -1,  1,  1, 0, 1,
   1,  1,  1, 1, 1,
   1,  1, -1, 1, 0,
  -1,  1,  1, 0, 1,
   1,  1, -1, 1, 0,
  -1,  1, -1, 0, 0,

  // Bottom (-Y)
  -1, -1, -1, 0, 1,
   1, -1, -1, 1, 1,
   1, -1,  1, 1, 0,
  -1, -1, -1, 0, 1,
   1, -1,  1, 1, 0,
  -1, -1,  1, 0, 0,
]);

const vertexCount = vertices.length / 5;

const vertexBuffer = device.createBuffer({
  size: vertices.byteLength,
  usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
});
device.queue.writeBuffer(vertexBuffer, 0, vertices);

const shader = device.createShaderModule({
  label: "Textured Cube Shader",
  code: shaderCode,
});

const pipeline = device.createRenderPipeline({
  label: "Textured Cube Pipeline",
  layout: "auto",
  vertex: {
    module: shader,
    entryPoint: "vs_main",
    buffers: [
      {
        arrayStride: 5 * 4,
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x3" },
          { shaderLocation: 1, offset: 3 * 4, format: "float32x2" },
        ],
      },
    ],
  },
  fragment: {
    module: shader,
    entryPoint: "fs_main",
    targets: [{ format }],
  },
  primitive: {
    topology: "triangle-list",
    cullMode: "back",
  },
  depthStencil: {
    format: "depth24plus",
    depthWriteEnabled: true,
    depthCompare: "less",
  },
});

// ── Texture loader ────────────────────────────────────────────────────────────

async function loadTextureOrCheckerboard(url: string): Promise<GPUTexture> {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);

    const blob = await res.blob();
    const image = await createImageBitmap(blob, { colorSpaceConversion: "none" });

    const tex = device.createTexture({
      size: [image.width, image.height, 1],
      format: "rgba8unorm",
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });

    device.queue.copyExternalImageToTexture(
      { source: image },
      { texture: tex },
      [image.width, image.height]
    );

    return tex;
  } catch (err) {
    console.warn("Texture load failed, using checkerboard fallback:", err);

    const w = 128, h = 128;
    const data = new Uint8Array(w * h * 4);

    // Each fallback gets a different tint so you can tell textures apart
    const tints = [
      [230, 80,  80],   // reddish  → textura1 fallback
      [80,  200, 80],   // greenish → textura2 fallback
      [80,  120, 230],  // blueish  → textura3 fallback
    ];
    const idx = parseInt(url.replace(/\D/g, "")) - 1;
    const tint = tints[idx % tints.length] ?? [200, 200, 200];

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const checker = ((x >> 4) & 1) ^ ((y >> 4) & 1);
        data[i + 0] = checker ? tint[0] : 35;
        data[i + 1] = checker ? tint[1] : 35;
        data[i + 2] = checker ? tint[2] : 35;
        data[i + 3] = 255;
      }
    }

    const tex = device.createTexture({
      size: [w, h, 1],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });

    device.queue.writeTexture(
      { texture: tex },
      data,
      { bytesPerRow: w * 4, rowsPerImage: h },
      [w, h, 1]
    );

    return tex;
  }
}

// Cargar las 3 texturas
const textures = await Promise.all([
  loadTextureOrCheckerboard("/textures/textura1.png"),
  loadTextureOrCheckerboard("/textures/textura2.png"),
  loadTextureOrCheckerboard("/textures/textura3.png"),
]);

const sampler = device.createSampler({
  magFilter: "linear",
  minFilter: "linear",
  addressModeU: "repeat",
  addressModeV: "repeat",
});

// ── Cubo individual ───────────────────────────────────────────────────────────

type RotAxis = "x" | "y" | "z" ;

interface CubeInstance {
  // Posición fija en el mundo
  tx: number;
  ty: number;
  tz: number;
  // Eje de rotación aleatorio
  axis: RotAxis;
  // Velocidad angular (rad/s)
  speed: number;
  // Ángulo acumulado
  angle: number;
  // Escala aleatoria
  scale: number;
  // Índice de textura (0-2)
  textureIndex: number;
  // Recursos GPU propios
  uniformBuffer: GPUBuffer;
  bindGroup: GPUBindGroup;
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function createCube(): CubeInstance {
  const textureIndex = Math.floor(Math.random() * 3);
  const axes: RotAxis[] = ["x", "y", "z"];
  const axis = axes[Math.floor(Math.random() * 3)];

  const uniformBuffer = device.createBuffer({
    size: 64,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: sampler },
      { binding: 2, resource: textures[textureIndex].createView() },
    ],
  });

  return {
    tx: rand(-10, 10),
    ty: rand(-10, 10),
    tz: rand(-10, 10),
    axis,
    speed: rand(0.5, 2.5) * (Math.random() < 0.5 ? 1 : -1),
    angle: rand(0, Math.PI * 2),
    scale: rand(0.4, 1.2),
    textureIndex,
    uniformBuffer,
    bindGroup,
  };
}

const cubes: CubeInstance[] = [];

// ── Cámara y teclado ──────────────────────────────────────────────────────────

const camera = new Camera();
const keys = new Set<string>();

window.addEventListener("keydown", (e) => {
  // Spawn cubo con espacio
  if (e.code === "Space" && !e.repeat) {
    cubes.push(createCube());
  }
  keys.add(e.key);
});
window.addEventListener("keyup", (e) => keys.delete(e.key));

// ── Loop principal ────────────────────────────────────────────────────────────

let lastTime = performance.now();

function frame(now: number) {
  const dt = Math.min(0.033, (now - lastTime) / 1000);
  lastTime = now;

  camera.update(keys, dt);

  const aspect = canvas.width / canvas.height;
  const proj = mat4.perspective((60 * Math.PI) / 180, aspect, 0.1, 100.0);
  const view = camera.getViewMatrix();
  const vp = mat4.multiply(proj, view);

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
        loadOp: "clear",
        storeOp: "store",
      },
    ],
    depthStencilAttachment: {
      view: depthTexture!.createView(),
      depthClearValue: 1.0,
      depthLoadOp: "clear",
      depthStoreOp: "store",
    },
  });

  pass.setPipeline(pipeline);
  pass.setVertexBuffer(0, vertexBuffer);

  for (const cube of cubes) {
    // Actualizar ángulo
    cube.angle += cube.speed * dt;

    // Construir matriz de rotación usando sen/cos de math.ts
    const R =
      cube.axis === "x" ? mat4.rotationX(cube.angle) :
      cube.axis === "y" ? mat4.rotationY(cube.angle) :
                          mat4.rotationZ(cube.angle);

    const T = mat4.translation(cube.tx, cube.ty, cube.tz);
    const S = mat4.scaling(cube.scale, cube.scale, cube.scale);

    // Model = T * R * S  (TRS)
    const model = mat4.multiply(T, mat4.multiply(R, S));
    const mvp = mat4.multiply(vp, model);

    device.queue.writeBuffer(cube.uniformBuffer, 0, mvp);

    pass.setBindGroup(0, cube.bindGroup);
    pass.draw(vertexCount);
  }

  pass.end();
  device.queue.submit([encoder.finish()]);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);