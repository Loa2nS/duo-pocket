/*
	Copyright (C) 2009-2019 DeSmuME team

	This file is free software: you can redistribute it and/or modify
	it under the terms of the GNU General Public License as published by
	the Free Software Foundation, either version 2 of the License, or
	(at your option) any later version.

	This file is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
	GNU General Public License for more details.

	You should have received a copy of the GNU General Public License
	along with the this software.  If not, see <http://www.gnu.org/licenses/>.
*/

#ifndef _RASTERIZE_H_
#define _RASTERIZE_H_

#include <vector>

#include "render3D.h"
#include "gfx3d.h"

#ifdef ENABLE_SSE2
#include <emmintrin.h>
#endif

#define SOFTRASTERIZER_MAX_THREADS 1

extern GPU3DInterface gpu3DRasterize;

class Task;
class SoftRasterizerRenderer;
struct edge_fx_fl;

struct SoftRasterizerClearParam
{
	SoftRasterizerRenderer *renderer;
	size_t startPixel;
	size_t endPixel;
};

struct SoftRasterizerPostProcessParams
{
	SoftRasterizerRenderer *renderer;
	size_t startLine;
	size_t endLine;
	bool enableEdgeMarking;
	bool enableFog;
	u32 fogColor;
	bool fogAlphaOnly;
};

class SoftRasterizerTexture : public Render3DTexture
{
private:
	void _clamp(s32 &val, const int size, const s32 sizemask) const;
	void _hclamp(s32 &val) const;
	void _vclamp(s32 &val) const;
	void _repeat(s32 &val, const int size, const s32 sizemask) const;
	void _hrepeat(s32 &val) const;
	void _vrepeat(s32 &val) const;
	void _flip(s32 &val, const int size, const s32 sizemask) const;
	void _hflip(s32 &val) const;
	void _vflip(s32 &val) const;
	
protected:
	u32 *_unpackData;
	u32 *_customBuffer;
	
	u32 *_renderData;
	s32 _renderWidth;
	s32 _renderHeight;
	s32 _renderWidthMask;
	s32 _renderHeightMask;
	u32 _renderWidthShift;
	
public:
	SoftRasterizerTexture(TEXIMAGE_PARAM texAttributes, u32 palAttributes);
	virtual ~SoftRasterizerTexture();
	
	virtual void Load();
	
	u32* GetUnpackData();
	
	u32* GetRenderData();
	s32 GetRenderWidth() const;
	s32 GetRenderHeight() const;
	s32 GetRenderWidthMask() const;
	s32 GetRenderHeightMask() const;
	u32 GetRenderWidthShift() const;
	
	void GetRenderSamplerCoordinates(const u8 wrapMode, s32 &iu, s32 &iv) const;
	
	void SetUseDeposterize(bool willDeposterize);
	void SetScalingFactor(size_t scalingFactor);
};

template <bool RENDERER>
class RasterizerUnit
{
protected:
	bool _debug_thisPoly;
	u32 _SLI_startLine;
	u32 _SLI_endLine;
	
	SoftRasterizerRenderer *_softRender;
	SoftRasterizerTexture *_currentTexture;
	const VERT *_verts[MAX_CLIPPED_VERTS];
	size_t _polynum;
	u8 _textureWrapMode;
	float _textureScaleS, _textureScaleT;
	s32 _equalTolerance; // DUO POCKET: margin of the "equal" depth test for the current span
	bool _smooth; // DUO POCKET: the current frame has smooth edges
	bool _isToleranceKnown; // DUO POCKET: only worked out for the spans that need it
	const edge_fx_fl *_toleranceEdges[2];
	float _toleranceSlope[2];
	s32 _surfaceTolerance; // DUO POCKET: how far apart two parts of a same surface can be inside one pixel
	float _surfaceSlopeLimit;
	
	Render3DError _SetupTexture(const POLY &thePoly, size_t polyRenderIndex);
	FORCEINLINE FragmentColor _sample(const float u, const float v);
	FORCEINLINE float _round_s(double val);
	
	template<bool ISSHADOWPOLYGON> FORCEINLINE void _shade(const PolygonMode polygonMode, const FragmentColor src, FragmentColor &dst, const float texCoordU, const float texCoordV);
	template<bool ISFRONTFACING, bool ISSHADOWPOLYGON> FORCEINLINE void _pixel(const POLYGON_ATTR polyAttr, const bool isTranslucent, const size_t fragmentIndex, FragmentColor &dstColor, float r, float g, float b, float invu, float invv, float z, float w);
	template<bool ISFRONTFACING, bool ISSHADOWPOLYGON, bool USELINEHACK> FORCEINLINE void _drawscanline(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const size_t framebufferWidth, const size_t framebufferHeight, edge_fx_fl *pLeft, edge_fx_fl *pRight);
	template<bool SLI, bool ISFRONTFACING, bool ISSHADOWPOLYGON, bool USELINEHACK> void _runscanlines(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const size_t framebufferWidth, const size_t framebufferHeight, const bool isHorizontal, edge_fx_fl *left, edge_fx_fl *right);
	
#ifdef ENABLE_SSE2
	template<bool ISFRONTFACING, bool ISSHADOWPOLYGON> FORCEINLINE void _pixel_SSE2(const POLYGON_ATTR polyAttr, const bool isTranslucent, const size_t fragmentIndex, FragmentColor &dstColor, const __m128 &srcColorf, float invu, float invv, float z, float w, const bool isCoverageKept = false);
	template<bool ISFRONTFACING, bool ISSHADOWPOLYGON, bool USELINEHACK> FORCEINLINE void _drawscanline_SSE2(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const size_t framebufferWidth, const size_t framebufferHeight, edge_fx_fl *pLeft, edge_fx_fl *pRight);
#endif
	
	template<bool ISFRONTFACING, bool ISSHADOWPOLYGON> FORCEINLINE void _fragment(const POLYGON_ATTR polyAttr, const bool isTranslucent, const size_t fragmentIndex, FragmentColor *dstColor, const __m128 &srcColorf, float invu, float invv, float z, float w);
	FORCEINLINE bool _shadeSmooth(const POLYGON_ATTR polyAttr, const __m128 &srcColorf, const float invu, const float invv, const float w, FragmentColor &out);
	template<bool ISFRONTFACING> FORCEINLINE void _writeSmooth(const POLYGON_ATTR polyAttr, const size_t index, FragmentColor &dst, const FragmentColor color, const u32 depth, const u32 coverage, const bool isTranslucent);
	FORCEINLINE void _pushUnder(const size_t adr, const FragmentColor color);
	template<bool ISFRONTFACING> void _pixelSmooth(const POLYGON_ATTR polyAttr, const bool isTranslucent, const bool isSampled, const size_t adr, FragmentColor *dstColor, const u32 coverage, const __m128 &srcColorf, const float invu, const float invv, const float z, const float w);
	template<bool ISFRONTFACING, bool ISSMOOTH> __attribute__((noinline)) size_t _spanOpaque(const POLYGON_ATTR polyAttr, const size_t first, FragmentColor *dstColor, const size_t length, __m128 &coord, __m128 &color, const __m128 coordStep, const __m128 colorStep);
	template<bool ISFRONTFACING, bool ISTRANSLUCENT> __attribute__((noinline)) void _spanSmooth(const POLYGON_ATTR polyAttr, size_t adr, FragmentColor *dstColor, const size_t length, __m128 coord, __m128 color, const __m128 coordStep, const __m128 colorStep);
	template<bool SLI, bool ISFRONTFACING> void _shape_smooth(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const s32 framebufferWidth, const s32 framebufferHeight, const CPoly &clippedPoly, const float strength, const float *exact);
	template<bool SLI, bool ISFRONTFACING> void _drawEdge(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const s32 framebufferWidth, const s32 framebufferHeight, const VERT *a, const VERT *b, const float nearerZ, const float nearerW, const bool isClosed);
	template<bool SLI, bool ISFRONTFACING> void _drawWireframe(const POLYGON_ATTR polyAttr, FragmentColor *dstColor, const s32 framebufferWidth, const s32 framebufferHeight, const int vertCount);
	template<bool SLI, bool ISFRONTFACING> void _drawThin(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const s32 framebufferWidth, const s32 framebufferHeight, const int vertCount);
	FORCEINLINE void _NeedTolerance();
	void _SetEqualTolerance(const edge_fx_fl *pLeft, const edge_fx_fl *pRight, const float dzdx, const float dinvwdx, const size_t framebufferHeight);
	template<int TYPE> FORCEINLINE void _rot_verts();
	template<bool ISFRONTFACING, int TYPE> void _sort_verts();
	template<bool ISFRONTFACING> bool _sort_verts(const int type);
	template<bool SLI, bool ISFRONTFACING, bool ISSHADOWPOLYGON, bool USELINEHACK> void _shape_engine(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const size_t framebufferWidth, const size_t framebufferHeight, int type);
	
public:
	void SetSLI(u32 startLine, u32 endLine, bool debug);
	void SetRenderer(SoftRasterizerRenderer *theRenderer);
	template<bool SLI, bool USELINEHACK> FORCEINLINE void Render();
};

#if defined(ENABLE_AVX)
class SoftRasterizerRenderer : public Render3D_AVX
#elif defined(ENABLE_SSE2)
class SoftRasterizerRenderer : public Render3D_SSE2
#elif defined(ENABLE_ALTIVEC)
class SoftRasterizerRenderer : public Render3D_Altivec
#else
class SoftRasterizerRenderer : public Render3D
#endif
{
private:
	void __InitTables();
	
protected:
	Task *_task;
	SoftRasterizerClearParam _threadClearParam[SOFTRASTERIZER_MAX_THREADS];
	SoftRasterizerPostProcessParams _threadPostprocessParam[SOFTRASTERIZER_MAX_THREADS];
	
	RasterizerUnit<true> _rasterizerUnit[SOFTRASTERIZER_MAX_THREADS];
	RasterizerUnit<false> _HACK_viewer_rasterizerUnit;
	
	const size_t _threadCount = 0;
	size_t _nativeLinesPerThread;
	size_t _nativePixelsPerThread;
	size_t _customLinesPerThread;
	size_t _customPixelsPerThread;
	
	u8 _fogTable[32768];
	FragmentColor _edgeMarkTable[8];
	bool _edgeMarkDisabled[8];
	
	bool _renderGeometryNeedsFinish;
	
	bool _enableHighPrecisionColorInterpolation;
	bool _enableLineHack;
	
	// SoftRasterizer-specific methods
	void _UpdateEdgeMarkColorTable(const u16 *edgeMarkColorTable);
	void _UpdateFogTable(const u8 *fogDensityTable);
	void _TransformVertices();
	s32 _GetFlatDepth(const CPoly &poly);
	void _GetPolygonStates();
	void _SetSmoothBuffers(const size_t pixelCount);
	void _SetTinyPolygon(const size_t index, const CPoly &poly, const float *px, const float *py, const float area, const float scale);
	void _MixSmoothEdges();
	bool _IsBehindOutline(const size_t i) const;
	
	// Base rendering methods
	virtual Render3DError BeginRender(const GFX3D &engine);
	virtual Render3DError RenderGeometry();
	virtual Render3DError EndRender();
	
	virtual Render3DError ClearUsingImage(const u16 *__restrict colorBuffer, const u32 *__restrict depthBuffer, const u8 *__restrict fogBuffer, const u8 opaquePolyID);
	virtual Render3DError ClearUsingValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes);
	
public:
	int _debug_drawClippedUserPoly;
	CACHE_ALIGN FragmentColor toonColor32LUT[32];
	FragmentAttributesBuffer *_framebufferAttributes;
	bool isPolyVisible[POLYLIST_SIZE];
	bool isPolyBackFacing[POLYLIST_SIZE];
	bool isPolyThin[POLYLIST_SIZE]; // DUO POCKET: at most one pixel thick on screen
	bool isPolyHiddenDot[POLYLIST_SIZE]; // DUO POCKET: single dot, beyond the distance where the console shows them
	bool isPolyLine[POLYLIST_SIZE]; // DUO POCKET: line or dot, without any surface
	
	// DUO POCKET: smooth edges. A pixel crossed by an edge keeps the part it covers (31 = all of it) and the color underneath.
	// The second half of the attributes and of the coverage belongs to the pixels underneath.
	bool _enableSmoothEdges;
	u8 *_coverage;
	FragmentColor *_colorUnder;
	u8 *_isOutlineKept; // the pixel crossed by an edge gets drawn without smoothing too
	size_t _underOffset;
	float polyStrength[POLYLIST_SIZE]; // coverage of tiny objects is raised, so that they stay in sight
	s32 polyExact[POLYLIST_SIZE]; // where the exact position of its vertices starts in the list below, or -1
	std::vector<float> _exactPositions;
	GFX3D_State *currentRenderState;
	
	bool _enableFragmentSamplingHack;
	bool _isNativePosition; // DUO POCKET: true when drawing at the console's own size
	
	SoftRasterizerRenderer();
	virtual ~SoftRasterizerRenderer();
	
	virtual ClipperMode GetPreferredPolygonClippingMode() const;
	
	void GetAndLoadAllTextures();
	void ProcessAllVertices();
	Render3DError RenderEdgeMarkingAndFog(const SoftRasterizerPostProcessParams &param);
	
	SoftRasterizerTexture* GetLoadedTextureFromPolygon(const POLY &thePoly, bool enableTexturing);
	
	// Base rendering methods
	virtual Render3DError Reset();
	virtual Render3DError ApplyRenderingSettings(const GFX3D_State &renderState);
	virtual Render3DError RenderFinish();
	virtual Render3DError RenderFlush(bool willFlushBuffer32, bool willFlushBuffer16);
	virtual void ClearUsingValues_Execute(const size_t startPixel, const size_t endPixel);
	virtual Render3DError SetFramebufferSize(size_t w, size_t h);
};

template <size_t SIMDBYTES>
class SoftRasterizer_SIMD : public SoftRasterizerRenderer
{
protected:
#if defined(ENABLE_AVX)
	v256u32 _clearColor_v256u32;
	v256u32 _clearDepth_v256u32;
	v256u8 _clearAttrOpaquePolyID_v256u8;
	v256u8 _clearAttrTranslucentPolyID_v256u8;
	v256u8 _clearAttrStencil_v256u8;
	v256u8 _clearAttrIsFogged_v256u8;
	v256u8 _clearAttrIsTranslucentPoly_v256u8;
	v256u8 _clearAttrPolyFacing_v256u8;
#elif defined(ENABLE_SSE2) || defined(ENABLE_ALTIVEC)
	v128u32 _clearColor_v128u32;
	v128u32 _clearDepth_v128u32;
	v128u8 _clearAttrOpaquePolyID_v128u8;
	v128u8 _clearAttrTranslucentPolyID_v128u8;
	v128u8 _clearAttrStencil_v128u8;
	v128u8 _clearAttrIsFogged_v128u8;
	v128u8 _clearAttrIsTranslucentPoly_v128u8;
	v128u8 _clearAttrPolyFacing_v128u8;
#endif
	
	virtual void LoadClearValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes) = 0;
	virtual Render3DError ClearUsingValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes);
	
public:
	SoftRasterizer_SIMD();
	
	virtual Render3DError SetFramebufferSize(size_t w, size_t h);
};

#if defined(ENABLE_AVX)
class SoftRasterizerRenderer_AVX : public SoftRasterizer_SIMD<32>
{
protected:
	virtual void LoadClearValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes);
	
public:
	virtual void ClearUsingValues_Execute(const size_t startPixel, const size_t endPixel);
};

#elif defined(ENABLE_SSE2)
class SoftRasterizerRenderer_SSE2 : public SoftRasterizer_SIMD<16>
{
protected:
	virtual void LoadClearValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes);
	
public:
	virtual void ClearUsingValues_Execute(const size_t startPixel, const size_t endPixel);
};

#elif defined(ENABLE_ALTIVEC)
class SoftRasterizerRenderer_Altivec : public SoftRasterizer_SIMD<16>
{
protected:
	virtual void LoadClearValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes);
	
public:
	virtual void ClearUsingValues_Execute(const size_t startPixel, const size_t endPixel);
};

#endif

#endif // _RASTERIZE_H_
