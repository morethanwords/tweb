import calcImageInBox from '@helpers/calcImageInBox';
import drawToCanvas from '@helpers/canvas/drawToCanvas';
import {Middleware} from '@helpers/middleware';
import loadDecodedImage from '@helpers/dom/loadDecodedImage';
import createVideoForDrawing from '@components/mediaEditor/canvas/createVideoForDrawing';
import {MediaType} from '@components/mediaEditor/types';


type LoadTextureArgs = {
  gl: WebGLRenderingContext;
  mediaSrc: string;
  mediaType: MediaType;
  videoTime: number;
  waitToSeek?: boolean;

  middleware?: Middleware;
};

type LoadTextureMedia = {
  width: number;
  height: number;
  image?: HTMLImageElement;
  video?: HTMLVideoElement;
};

type LoadTextureResult = {
  texture: WebGLTexture;
  media: LoadTextureMedia;
};

// * a texture over the GPU's limit is refused without an error and drawn black; the shaders go by shares of the picture, so
// * a smaller copy lies the same
function fitTexture(image: HTMLImageElement, maxSize: number): TexImageSource {
  const {naturalWidth, naturalHeight} = image;
  if(Math.max(naturalWidth, naturalHeight) <= maxSize) return image;

  const {width, height} = calcImageInBox(naturalWidth, naturalHeight, maxSize, maxSize);
  return drawToCanvas(image, Math.max(1, width), Math.max(1, height));
}

export async function loadTexture({gl, mediaSrc, mediaType, videoTime, waitToSeek, middleware}: LoadTextureArgs): Promise<LoadTextureResult | undefined> {
  let media: LoadTextureMedia;
  let source: TexImageSource;

  if(mediaType === 'image') {
    const image = await loadDecodedImage(mediaSrc);

    media = {
      image,
      width: image.naturalWidth,
      height: image.naturalHeight
    };
    source = fitTexture(image, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  } else {
    const video = await createVideoForDrawing(mediaSrc, {currentTime: videoTime, waitToSeek, middleware});

    media = {
      video,
      width: video.videoWidth,
      height: video.videoHeight
    };
    source = video;
  }

  if(middleware && !middleware() || gl.isContextLost()) return;
  const texture = gl.createTexture();
  if(!texture) return;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  // premultiplied, as the canvas takes the shader's output; the context keeps it for a video's frames, which have no alpha
  // Premultiply before filtering so the RGB of fully transparent texels cannot bleed into visible edges.
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  return {media, texture};
}
