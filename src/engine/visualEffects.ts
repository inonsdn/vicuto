import { cubeBytes, lookValue, needsVisualProcessing, numeric, type ClipLook, type CubeLut } from '../lib/visualEffects';

export const VERTEX=`#version 300 es
in vec2 position;
out vec2 uv;
void main(){uv=position*0.5+0.5;gl_Position=vec4(position,0.,1.);}
`;
export const FRAGMENT=`#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 uv;
out vec4 outColor;
uniform sampler2D picture;
uniform sampler3D lut;
uniform vec2 pixels;
uniform vec4 adjustA; // brightness, contrast, saturation, exposure
uniform vec4 adjustB; // temperature, tint, highlights, shadows
uniform vec4 adjustC; // vignette, sharpen, blur, lut mix
uniform vec4 effectA; // mosaic, glitch, RGB split, grain
uniform vec4 effectB; // zoom shake, mirror, chroma tolerance, spill
uniform vec4 maskParams; // mask type, feather, invert, chroma on
uniform vec4 maskRect; // center x/y and width/height
uniform vec3 lower;
uniform vec3 upper;
uniform float lutSize;
uniform float time;
float rand(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
vec4 sampleAt(vec2 p){return texture(picture,clamp(p,0.,1.));}
void main(){
  vec2 p=uv;
  if(effectB.y>0.5) p.x=1.-p.x;
  if(effectB.x>0.) p=(p-.5)/(1.+.18*effectB.x)+.5+effectB.x*vec2(sin(time*79.),cos(time*67.))*.025;
  if(effectA.y>0.) p.x+=(rand(vec2(floor(p.y*20.),floor(time*12.)))-.5)*.25*effectA.y;
  if(effectA.x>0.){float block=1.+effectA.x*50.;p=(floor(p*pixels/block)+.5)*block/pixels;}
  vec4 rgba=sampleAt(p);
  vec2 d=max(vec2(1.),adjustC.z*12.)/pixels;
  if(adjustC.z>0. || adjustC.y>0.){
    vec4 n=(sampleAt(p+vec2(d.x,0.))+sampleAt(p-vec2(d.x,0.))+sampleAt(p+vec2(0.,d.y))+sampleAt(p-vec2(0.,d.y)))*.25;
    rgba=mix(rgba,n,adjustC.z*.85);
    rgba.rgb+=adjustC.y*(rgba.rgb-n.rgb)*2.;
  }
  if(effectA.z>0.){
    rgba.r=sampleAt(p+vec2(effectA.z*.03,0.)).r;
    rgba.b=sampleAt(p-vec2(effectA.z*.03,0.)).b;
  }
  if(maskParams.w>.5){
    float green=rgba.g-max(rgba.r,rgba.b);
    float key=smoothstep(max(0.,.38-effectB.z*.37),max(.015,.65-effectB.z*.5),green);
    rgba.a*=1.-key;
    rgba.g=mix(rgba.g,min(rgba.g,max(rgba.r,rgba.b)),effectB.w*smoothstep(0.,.22,green));
  }
  vec3 color=rgba.rgb*exp2(adjustA.w*2.)+adjustA.x*.5;
  color=(color-.5)*(1.+adjustA.y*.9)+.5;
  color+=vec3(adjustB.x*.20,-abs(adjustB.x)*.025,-adjustB.x*.20);
  color+=vec3(adjustB.y*.10,-adjustB.y*.13,adjustB.y*.10);
  float light=dot(color,vec3(.2126,.7152,.0722));
  color+=adjustB.z*smoothstep(.35,1.,light)*.35+adjustB.w*(1.-smoothstep(0.,.65,light))*.35;
  color=mix(vec3(dot(color,vec3(.2126,.7152,.0722))),color,1.+adjustA.z);
  if(lutSize>1.&&adjustC.w>0.){
    vec3 index=(clamp((color-lower)/(upper-lower),0.,1.)*(lutSize-1.)+.5)/lutSize;
    color=mix(color,texture(lut,index).rgb,adjustC.w);
  }
  color*=1.-adjustC.x*smoothstep(.20,.70,length(uv-.5))*.85;
  color+=(rand(floor(uv*pixels)+floor(time*24.))-.5)*effectA.w*.25;
  if(maskParams.x>.5){
    vec2 q=abs(uv-maskRect.xy)/max(maskRect.zw*.5,vec2(.005));
    float dist=maskParams.x<1.5?max(q.x,q.y)-1.:maskParams.x<2.5?length(q)-1.:uv.y-maskRect.y;
    float feather=max(.001,maskParams.y*(maskParams.x<2.5 ? .7 : .25));
    float alpha=1.-smoothstep(-feather,feather,dist);
    rgba.a*=mix(alpha,1.-alpha,maskParams.z);
  }
  outColor=vec4(clamp(color,0.,1.),clamp(rgba.a,0.,1.));
}`;

export class VisualProcessor {
  private canvas: OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private picture: WebGLTexture;
  private lutTexture: WebGLTexture;
  private lut?: CubeLut;
  private sourceW=0;
  private sourceH=0;
  private uniforms=new Map<string,WebGLUniformLocation|null>();
  constructor() {
    this.canvas=new OffscreenCanvas(1,1);
    const gl=this.canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:false,antialias:false,preserveDrawingBuffer:true});
    if(!gl) throw new Error('Visual effects require WebGL2.');
    this.gl=gl;
    const compile=(type:number,src:string)=>{
      const shader=gl.createShader(type)!; gl.shaderSource(shader,src);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader)??'Shader compile failed.');
      return shader;
    };
    const vert=compile(gl.VERTEX_SHADER,VERTEX),frag=compile(gl.FRAGMENT_SHADER,FRAGMENT);
    const p=gl.createProgram()!; gl.attachShader(p,vert);gl.attachShader(p,frag);gl.linkProgram(p);
    gl.deleteShader(vert);gl.deleteShader(frag);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)??'Shader link failed.');
    this.program=p; gl.useProgram(p);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    const position=gl.getAttribLocation(p,'position');gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
    this.picture=gl.createTexture()!; this.lutTexture=gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.picture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.uniform1i(this.u('picture'),0);
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_3D,this.lutTexture);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_3D,axis,gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    gl.texImage3D(gl.TEXTURE_3D,0,gl.RGB8,1,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array(3));
    gl.uniform1i(this.u('lut'),1);
  }
  private u(key:string) {
    if(!this.uniforms.has(key)) this.uniforms.set(key,this.gl.getUniformLocation(this.program,key));
    return this.uniforms.get(key)??null;
  }
  render(source: CanvasImageSource,sw:number,sh:number,look:ClipLook,t:number): CanvasImageSource {
    const gl=this.gl;
    if(gl.isContextLost()) throw new Error('Visual effects GPU context lost.');
    const max=gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if(sw>max||sh>max) throw new Error('Clip exceeds GPU texture dimensions.');
    const w=sw,h=sh;
    if(this.canvas.width!==w)this.canvas.width=w;
    if(this.canvas.height!==h)this.canvas.height=h;
    gl.viewport(0,0,w,h);gl.useProgram(this.program);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.picture);
    if(sw!==this.sourceW||sh!==this.sourceH){
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source as TexImageSource);
      this.sourceW=sw;this.sourceH=sh;
    }else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,source as TexImageSource);
    if(look.lut&&this.lut!==look.lut){
      const bytes=cubeBytes(look.lut);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_3D,this.lutTexture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      const n=look.lut.size;
      gl.texImage3D(gl.TEXTURE_3D,0,gl.RGB8,n,n,n,0,gl.RGB,gl.UNSIGNED_BYTE,bytes);
      this.lut=look.lut;
    }
    const a=(k:Parameters<typeof lookValue>[1])=>lookValue(look,k,-100,100)/100;
    const b=(k:Parameters<typeof lookValue>[1],d=0)=>lookValue(look,k,0,100,d)/100;
    gl.uniform2f(this.u('pixels'),w,h);
    gl.uniform4f(this.u('adjustA'),a('brightness'),a('contrast'),a('saturation'),a('exposure'));
    gl.uniform4f(this.u('adjustB'),a('temperature'),a('tint'),a('highlights'),a('shadows'));
    gl.uniform4f(this.u('adjustC'),b('vignette'),b('sharpen'),b('blur'),numeric(look.lutMix,0,100,100)/100);
    gl.uniform4f(this.u('effectA'),b('mosaic'),b('glitch'),b('rgbSplit'),b('grain'));
    gl.uniform4f(this.u('effectB'),b('zoomShake'),look.mirror?1:0,b('keyTolerance',60),b('keySpill',50));
    const mask=look.mask==='rectangle'?1:look.mask==='ellipse'?2:look.mask==='linear'?3:0;
    gl.uniform4f(this.u('maskParams'),mask,b('maskFeather',15),look.maskInvert?1:0,look.chromaKey?1:0);
    gl.uniform4f(this.u('maskRect'),numeric(look.maskX,0,100,50)/100,1-numeric(look.maskY,0,100,50)/100,
      numeric(look.maskWidth,1,100,80)/100,numeric(look.maskHeight,1,100,80)/100);
    gl.uniform3fv(this.u('lower'),look.lut?.domainMin??[0,0,0]);gl.uniform3fv(this.u('upper'),look.lut?.domainMax??[1,1,1]);
    gl.uniform1f(this.u('lutSize'),look.lut?.size??0);gl.uniform1f(this.u('time'),Number.isFinite(t)?t:0);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    return this.canvas;
  }
}
let processor: VisualProcessor|undefined;
export function processVisual(source:CanvasImageSource,sw:number,sh:number,look:ClipLook|undefined,t:number): CanvasImageSource {
  if(!look||!needsVisualProcessing(look)) return source;
  processor??=new VisualProcessor();
  return processor.render(source,sw,sh,look,t);
}
