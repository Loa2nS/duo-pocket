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

//nothing in this file should be assumed to be accurate
//
//the shape rasterizers contained herein are based on code supplied by Chris Hecker from 
//http://chrishecker.com/Miscellaneous_Technical_Articles


//TODO - due to a late change of a y-coord flipping, our winding order is wrong
//this causes us to have to flip the verts for every front-facing poly.
//a performance improvement would be to change the winding order logic
//so that this is done less frequently

//Shadow test cases
// * SM64 -- Standing near signs and blocks. Note: shadows-behind-trees looks bad in that game.
// * MKDS -- Shadows under cart in kart selector (the shadows in mario kart are complicated concave shapes)
// * MKDS -- no junk beneath platform in kart selector / no shadow beneath grate floor in bowser stage
// * MKDS -- 150cc mirror cup turns all the models inside out
// * The Wizard of Oz: Beyond the Yellow Brick Road -- shadows under Dorothy and Toto
// * Kingdom Hearts Re:coded -- shadow under Sora
// * Golden Sun: Dark Dawn -- shadow under the main character

#include "rasterize.h"

#include <algorithm>
#include <assert.h>
#include <math.h>
#include <string.h>

#if defined(_MSC_VER) && _MSC_VER == 1600
#define SLEEP_HACK_2011
#endif

#ifdef SLEEP_HACK_2011
#include <Windows.h>
#endif

#ifndef _MSC_VER 
#include <stdint.h>
#endif

#ifdef ENABLE_SSE2
#include <emmintrin.h>
#endif

#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif

#include "matrix.h"
#include "render3D.h"
#include "MMU.h"
#include "NDSSystem.h"
#include "utils/bits.h"
#include "utils/task.h"
#include "./utils/colorspacehandler/colorspacehandler.h"
#include "filter/filter.h"
#include "filter/xbrz.h"

//#undef FORCEINLINE
//#define FORCEINLINE
//#undef INLINE
//#define INLINE

using std::min;
using std::max;
using std::swap;

template<typename T> T _min(T a, T b, T c) { return min(min(a,b),c); }
template<typename T> T _max(T a, T b, T c) { return max(max(a,b),c); }
template<typename T> T _min(T a, T b, T c, T d) { return min(_min(a,b,d),c); }
template<typename T> T _max(T a, T b, T c, T d) { return max(_max(a,b,d),c); }

//DUO POCKET: coverage of a pixel that no edge crosses, in steps of the console
#define FULL_COVERAGE 31

//DUO POCKET: rounding errors in the depth of two polygons that touch
#define SURFACE_TOLERANCE 24

//DUO POCKET: pixel turned into an outline by the edge marking: half of it, with a mark
#define OUTLINE_COVERAGE 0x90

static u32 inverse_table[64]; // DUO POCKET: 65536 / n, rounded up

static u8 modulate_table[64][64];

#ifdef ENABLE_SSE2
//DUO POCKET: same as _mm_cvttps_epi32, which gets very slow once compiled for the web (one number at a time)
static FORCEINLINE __m128i TruncateFour(const __m128 a)
{
#ifdef __wasm_simd128__
	return (__m128i)wasm_i32x4_trunc_sat_f32x4((v128_t)a);
#else
	return _mm_cvttps_epi32(a);
#endif
}
#endif
static u8 decal_table[32][64][64];

////optimized float floor useful in limited cases
////from http://www.stereopsis.com/FPU.html#convert
////(unfortunately, it relies on certain FPU register settings)
//int Real2Int(double val)
//{
//	const double _double2fixmagic = 68719476736.0*1.5;     //2^36 * 1.5,  (52-_shiftamt=36) uses limited precisicion to floor
//	const int _shiftamt        = 16;                    //16.16 fixed point representation,
//
//	#ifdef MSB_FIRST
//		#define iman_				1
//	#else
//		#define iman_				0
//	#endif
//
//	val		= val + _double2fixmagic;
//	return ((int*)&val)[iman_] >> _shiftamt; 
//}

//// this probably relies on rounding settings..
//int Real2Int(float val)
//{
//	//val -= 0.5f;
//	//int temp;
//	//__asm {
//	//	fld val;
//	//	fistp temp;
//	//}
//	//return temp;
//	return 0;
//}


//doesnt work yet
static FORCEINLINE int fastFloor(float f)
{
	float temp = f + 1.f;
	int ret = (*((u32*)&temp))&0x7FFFFF;
	return ret;
}


//INLINE static void SubmitVertex(int vert_index, VERT& rawvert)
//{
//	verts[vert_index] = &rawvert;
//}

static FORCEINLINE int iround(float f) {
	return (int)f; //lol
}


typedef int fixed28_4;

// handle floor divides and mods correctly 
static FORCEINLINE void FloorDivMod(long Numerator, long Denominator, long &Floor, long &Mod, bool& failure)
{
	//These must be caused by invalid or degenerate shapes.. not sure yet.
	//check it out in the mario face intro of SM64
	//so, we have to take out the assert.
	//I do know that we handle SOME invalid shapes without crashing,
	//since I see them acting poppy in a way that doesnt happen in the HW.. so alas it is also incorrect.
	//This particular incorrectness is not likely ever to get fixed!

	//assert(Denominator > 0);		

	//but we have to bail out since our handling for these cases currently steps scanlines 
	//the wrong way and goes totally nuts (freezes)
	if(Denominator<=0) 
		failure = true;

	if(Numerator >= 0) {
		// positive case, C is okay
		Floor = Numerator / Denominator;
		Mod = Numerator % Denominator;
	} else {
		// Numerator is negative, do the right thing
		Floor = -((-Numerator) / Denominator);
		Mod = (-Numerator) % Denominator;
		if(Mod) {
			// there is a remainder
			Floor--; Mod = Denominator - Mod;
		}
	}
}

static FORCEINLINE fixed28_4 FloatToFixed28_4( float Value ) {
	return (fixed28_4)(Value * 16);
}
static FORCEINLINE float Fixed28_4ToFloat( fixed28_4 Value ) {
	return Value / 16.0f;
}
//inline fixed16_16 FloatToFixed16_16( float Value ) {
//	return (fixed16_6)(Value * 65536);
//}
//inline float Fixed16_16ToFloat( fixed16_16 Value ) {
//	return Value / 65536.0;
//}
static FORCEINLINE fixed28_4 Fixed28_4Mul( fixed28_4 A, fixed28_4 B ) {
	// could make this asm to prevent overflow
	return (A * B) / 16;	// 28.4 * 28.4 = 24.8 / 16 = 28.4
}
static FORCEINLINE int Ceil28_4( fixed28_4 Value ) {
	int ReturnValue;
	int Numerator = Value - 1 + 16;
	if(Numerator >= 0) {
		ReturnValue = Numerator/16;
	} else {
		// deal with negative numerators correctly
		ReturnValue = -((-Numerator)/16);
		ReturnValue -= ((-Numerator) % 16) ? 1 : 0;
	}
	return ReturnValue;
}

struct edge_fx_fl {
	edge_fx_fl() {}
	edge_fx_fl(int Top, int Bottom, VERT** verts, bool& failure, const bool isNative);
	FORCEINLINE int Step();

	VERT** verts;
	long X, XStep, Numerator, Denominator;			// DDA info for x
	long ErrorTerm;
	int Y, Height;					// current y and vertical count
	
	struct Interpolant {
		float curr, step, stepExtra;
		FORCEINLINE void doStep() { curr += step; }
		FORCEINLINE void doStepExtra() { curr += stepExtra; }
		FORCEINLINE void initialize(float value) {
			curr = value;
			step = 0;
			stepExtra = 0;
		}
		FORCEINLINE void initialize(float top, float bottom, float dx, float dy, long inXStep, float XPrestep, float YPrestep) {
			dx = 0;
			dy *= (bottom-top);
			curr = top + YPrestep * dy + XPrestep * dx;
			step = inXStep * dx + dy;
			stepExtra = dx;
		}
	};
	
	static const int NUM_INTERPOLANTS = 7;
	union {
		struct {
			Interpolant invw,z,u,v,color[3];
		};
		Interpolant interpolants[NUM_INTERPOLANTS];
	};
	void FORCEINLINE doStepInterpolants() { for(int i=0;i<NUM_INTERPOLANTS;i++) interpolants[i].doStep(); }
	void FORCEINLINE doStepExtraInterpolants() { for(int i=0;i<NUM_INTERPOLANTS;i++) interpolants[i].doStepExtra(); }
};

FORCEINLINE edge_fx_fl::edge_fx_fl(int Top, int Bottom, VERT** verts, bool& failure, const bool isNative) {
	this->verts = verts;
	Y = Ceil28_4((fixed28_4)verts[Top]->y);
	int YEnd = Ceil28_4((fixed28_4)verts[Bottom]->y);
	Height = YEnd - Y;
	X = Ceil28_4((fixed28_4)verts[Top]->x);
	int XEnd = Ceil28_4((fixed28_4)verts[Bottom]->x);
	int Width = XEnd - X; // can be negative

	// even if Height == 0, give some info for horizontal line poly
	if(Height != 0 || Width != 0)
	{
		long dN = long(verts[Bottom]->y - verts[Top]->y);
		long dM = long(verts[Bottom]->x - verts[Top]->x);
		if (dN != 0)
		{
			//DUO POCKET: the console rounds edges down. At the native size, do the same.
			long InitialNumerator = (long)(dM*16*Y - dM*verts[Top]->y + dN*verts[Top]->x) + ((isNative) ? 0 : (dN*16 - 1));
			FloorDivMod(InitialNumerator,dN*16,X,ErrorTerm,failure);
			FloorDivMod(dM*16,dN*16,XStep,Numerator,failure);
			Denominator = dN*16;
		}
		else
		{
			XStep = Width;
			Numerator = 0;
			ErrorTerm = 0;
			Denominator = 1;
			dN = 1;
		}
	
		float YPrestep = Fixed28_4ToFloat((fixed28_4)(Y*16 - verts[Top]->y));
		float XPrestep = Fixed28_4ToFloat((fixed28_4)(X*16 - verts[Top]->x));

		float dy = 1/Fixed28_4ToFloat(dN);
		float dx = 1/Fixed28_4ToFloat(dM);
		
		invw.initialize(1/verts[Top]->w,1/verts[Bottom]->w,dx,dy,XStep,XPrestep,YPrestep);
		u.initialize(verts[Top]->u,verts[Bottom]->u,dx,dy,XStep,XPrestep,YPrestep);
		v.initialize(verts[Top]->v,verts[Bottom]->v,dx,dy,XStep,XPrestep,YPrestep);
		z.initialize(verts[Top]->z,verts[Bottom]->z,dx,dy,XStep,XPrestep,YPrestep);
		for(int i=0;i<3;i++)
			color[i].initialize(verts[Top]->fcolor[i],verts[Bottom]->fcolor[i],dx,dy,XStep,XPrestep,YPrestep);
	}
	else
	{
		// even if Width == 0 && Height == 0, give some info for pixel poly
		// example: Castlevania Portrait of Ruin, warp stone
		XStep = 1;
		Numerator = 0;
		Denominator = 1;
		ErrorTerm = 0;
		invw.initialize(1/verts[Top]->w);
		u.initialize(verts[Top]->u);
		v.initialize(verts[Top]->v);
		z.initialize(verts[Top]->z);
		for(int i=0;i<3;i++)
			color[i].initialize(verts[Top]->fcolor[i]);
	}
}

FORCEINLINE int edge_fx_fl::Step() {
	X += XStep; Y++; Height--;
	doStepInterpolants();

	ErrorTerm += Numerator;
	if(ErrorTerm >= Denominator) {
		X++;
		ErrorTerm -= Denominator;
		doStepExtraInterpolants();
	}
	return Height;
}	



static FORCEINLINE void alphaBlend(FragmentColor &dst, const FragmentColor src)
{
	if (src.a == 0)
	{
		return;
	}
	
	if (src.a == 31 || dst.a == 0)
	{
		dst = src;
	}
	else if (!gfx3d.renderState.enableAlphaBlending)
	{
		//DUO POCKET: without blending, only the color is replaced. The pixel stays as solid as it was, otherwise the 2D
		//layers would show through (shadow under the karts in the kart selection screen of Mario Kart DS).
		const u8 alpha = max(src.a, dst.a);
		dst = src;
		dst.a = alpha;
	}
	else
	{
		const u8 alpha = src.a + 1;
		const u8 invAlpha = 32 - alpha;
		dst.r = (alpha*src.r + invAlpha*dst.r) >> 5;
		dst.g = (alpha*src.g + invAlpha*dst.g) >> 5;
		dst.b = (alpha*src.b + invAlpha*dst.b) >> 5;
		dst.a = max(src.a, dst.a);
	}
}

static FORCEINLINE void EdgeBlend(FragmentColor &dst, const FragmentColor src)
{
	if (src.a == 31 || dst.a == 0)
	{
		dst = src;
	}
	else
	{
		const u8 alpha = src.a + 1;
		const u8 invAlpha = 32 - alpha;
		dst.r = (alpha*src.r + invAlpha*dst.r) >> 5;
		dst.g = (alpha*src.g + invAlpha*dst.g) >> 5;
		dst.b = (alpha*src.b + invAlpha*dst.b) >> 5;
		dst.a = max(src.a, dst.a);
	}
}

template<bool RENDERER>
Render3DError RasterizerUnit<RENDERER>::_SetupTexture(const POLY &thePoly, size_t polyRenderIndex)
{
	SoftRasterizerTexture *theTexture = (SoftRasterizerTexture *)this->_softRender->GetTextureByPolygonRenderIndex(polyRenderIndex);
	this->_currentTexture = theTexture;
	
	if (!theTexture->IsSamplingEnabled())
	{
		return RENDER3DERROR_NOERR;
	}
	
	this->_textureWrapMode = thePoly.texParam.TextureWrapMode;
	this->_textureScaleS = (float)theTexture->GetRenderWidth()  / (float)theTexture->GetWidth();
	this->_textureScaleT = (float)theTexture->GetRenderHeight() / (float)theTexture->GetHeight();
	
	theTexture->ResetCacheAge();
	theTexture->IncreaseCacheUsageCount(1);
	
	return RENDER3DERROR_NOERR;
}

template<bool RENDERER>
FORCEINLINE FragmentColor RasterizerUnit<RENDERER>::_sample(const float u, const float v)
{
	//finally, we can use floor here. but, it is slower than we want.
	//the best solution is probably to wait until the pipeline is full of fixed point
	//
	//DUO POCKET: coordinates often fall right on a texel boundary (sprites and text drawn 1:1). A tiny nudge keeps rounding
	//errors from picking the previous texel, which used to repeat a whole column of the picture.
	const float nudge = 1.0f / 512.0f;
	s32 iu = 0;
	s32 iv = 0;
	
	if (!this->_softRender->_enableFragmentSamplingHack)
	{
		iu = s32floor((u + nudge) * this->_textureScaleS);
		iv = s32floor((v + nudge) * this->_textureScaleT);
	}
	else
	{
		iu = this->_round_s(u * this->_textureScaleS);
		iv = this->_round_s(v * this->_textureScaleT);
	}
	
	const u32 *textureData = this->_currentTexture->GetRenderData();
	this->_currentTexture->GetRenderSamplerCoordinates(this->_textureWrapMode, iu, iv);
	
	FragmentColor color;
	color.color = textureData[( iv << this->_currentTexture->GetRenderWidthShift() ) + iu];
	
	return color;
}

//round function - tkd3
template<bool RENDERER>
FORCEINLINE float RasterizerUnit<RENDERER>::_round_s(double val)
{
	if (val > 0.0)
	{
		return floorf(val*256.0f+0.5f)/256.0f; //this value(256.0) is good result.(I think)
	}
	else
	{
		return -1.0*floorf(fabs(val)*256.0f+0.5f)/256.0f;
	}
}

template<bool RENDERER> template<bool ISSHADOWPOLYGON>
FORCEINLINE void RasterizerUnit<RENDERER>::_shade(const PolygonMode polygonMode, const FragmentColor src, FragmentColor &dst, const float texCoordU, const float texCoordV)
{
	if (ISSHADOWPOLYGON)
	{
		dst = src;
		return;
	}
	
	static const FragmentColor colorWhite = MakeFragmentColor(0x3F, 0x3F, 0x3F, 0x1F);
	const FragmentColor mainTexColor = (this->_currentTexture->IsSamplingEnabled()) ? this->_sample(texCoordU, texCoordV) : colorWhite;
	
	switch (polygonMode)
	{
		case POLYGON_MODE_MODULATE:
			dst.r = modulate_table[mainTexColor.r][src.r];
			dst.g = modulate_table[mainTexColor.g][src.g];
			dst.b = modulate_table[mainTexColor.b][src.b];
			dst.a = modulate_table[GFX3D_5TO6_LOOKUP(mainTexColor.a)][GFX3D_5TO6_LOOKUP(src.a)]>>1;
			//dst.a = 28;
			//#ifdef _MSC_VER
			//if(GetAsyncKeyState(VK_SHIFT)) {
			//	//debugging tricks
			//	dst = shader.materialColor;
			//	if(GetAsyncKeyState(VK_TAB)) {
			//		u8 alpha = dst.a;
			//		dst.color = polynum*8+8;
			//		dst.a = alpha;
			//	}
			//}
			//#endif
			break;
			
		case POLYGON_MODE_DECAL:
		{
			if (this->_currentTexture->IsSamplingEnabled())
			{
				dst.r = decal_table[mainTexColor.a][mainTexColor.r][src.r];
				dst.g = decal_table[mainTexColor.a][mainTexColor.g][src.g];
				dst.b = decal_table[mainTexColor.a][mainTexColor.b][src.b];
				dst.a = src.a;
			}
			else
			{
				dst = src;
			}
		}
			break;
			
		case POLYGON_MODE_TOONHIGHLIGHT:
		{
			const FragmentColor toonColor = this->_softRender->toonColor32LUT[src.r >> 1];
			
			if (gfx3d.renderState.shading == PolygonShadingMode_Highlight)
			{
				// Tested in the "Shadows of Almia" logo in the Pokemon Ranger: Shadows of Almia title screen.
				// Also tested in Advance Wars: Dual Strike and Advance Wars: Days of Ruin when tiles highlight
				// during unit selection.
				dst.r = modulate_table[mainTexColor.r][src.r];
				dst.g = modulate_table[mainTexColor.g][src.r];
				dst.b = modulate_table[mainTexColor.b][src.r];
				dst.a = modulate_table[GFX3D_5TO6_LOOKUP(mainTexColor.a)][GFX3D_5TO6_LOOKUP(src.a)] >> 1;
				
				dst.r = min<u8>(0x3F, (dst.r + toonColor.r));
				dst.g = min<u8>(0x3F, (dst.g + toonColor.g));
				dst.b = min<u8>(0x3F, (dst.b + toonColor.b));
			}
			else
			{
				dst.r = modulate_table[mainTexColor.r][toonColor.r];
				dst.g = modulate_table[mainTexColor.g][toonColor.g];
				dst.b = modulate_table[mainTexColor.b][toonColor.b];
				dst.a = modulate_table[GFX3D_5TO6_LOOKUP(mainTexColor.a)][GFX3D_5TO6_LOOKUP(src.a)] >> 1;
			}
		}
			break;
			
		case POLYGON_MODE_SHADOW:
			//is this right? only with the material color?
			dst = src;
			break;
	}
}

template<bool RENDERER> template<bool ISFRONTFACING, bool ISSHADOWPOLYGON>
FORCEINLINE void RasterizerUnit<RENDERER>::_pixel(const POLYGON_ATTR polyAttr, const bool isTranslucent, const size_t fragmentIndex, FragmentColor &dstColor, float r, float g, float b, float invu, float invv, float z, float w)
{
	FragmentColor newDstColor32;
	FragmentColor shaderOutput;
	bool isOpaquePixel;
	
	u32 &dstAttributeDepth				= this->_softRender->_framebufferAttributes->depth[fragmentIndex];
	u8 &dstAttributeOpaquePolyID		= this->_softRender->_framebufferAttributes->opaquePolyID[fragmentIndex];
	u8 &dstAttributeTranslucentPolyID	= this->_softRender->_framebufferAttributes->translucentPolyID[fragmentIndex];
	u8 &dstAttributeStencil				= this->_softRender->_framebufferAttributes->stencil[fragmentIndex];
	u8 &dstAttributeIsFogged			= this->_softRender->_framebufferAttributes->isFogged[fragmentIndex];
	u8 &dstAttributeIsTranslucentPoly	= this->_softRender->_framebufferAttributes->isTranslucentPoly[fragmentIndex];
	u8 &dstAttributePolyFacing			= this->_softRender->_framebufferAttributes->polyFacing[fragmentIndex];
	
	// not sure about the w-buffer depth value: this value was chosen to make the skybox, castle window decals, and water level render correctly in SM64
	//
	// When using z-depth, be sure to test against the following test cases:
	// - The drawing of the overworld map in Dragon Quest IV
	// - The drawing of all units on the map in Advance Wars: Days of Ruin

	// Note that an IEEE-754 single-precision float uses a 23-bit significand. Therefore, we will multiply the
	// Z-depth by a 22-bit significand for safety.
	const u32 newDepth = (gfx3d.renderState.wbuffer) ? u32floor(w * 4096.0f) : u32floor(z * 4194303.0f) << 2;
	
	// run the depth test
	bool depthFail = false;
	
	if (polyAttr.DepthEqualTest_Enable)
	{
		// The EQUAL depth test is used if the polygon requests it. Note that the NDS doesn't perform
		// a true EQUAL test -- there is a set tolerance to it that makes it easier for pixels to
		// pass the depth test.
		const u32 minDepth = (u32)max<s32>(0x00000000, (s32)dstAttributeDepth - this->_equalTolerance);
		const u32 maxDepth = min<u32>(0x00FFFFFF, dstAttributeDepth + this->_equalTolerance);
		
		if (newDepth < minDepth || newDepth > maxDepth)
		{
			depthFail = true;
		}
	}
	else if ( (ISFRONTFACING && (dstAttributePolyFacing == PolyFacing_Back)) && (dstColor.a == 0x1F))
	{
		// The LEQUAL test is used in the special case where an incoming front-facing polygon's pixel
		// is to be drawn on top of a back-facing polygon's opaque pixel.
		//
		// Test case: The Customize status screen in Sands of Destruction requires this type of depth
		// test in order to correctly show the animating characters.
		if (newDepth > dstAttributeDepth)
		{
			depthFail = true;
		}
	}
	else
	{
		// The LESS depth test is the default type of depth test for all other conditions.
		if (newDepth >= dstAttributeDepth)
		{
			depthFail = true;
		}
	}

	if (depthFail)
	{
		//shadow mask polygons set stencil bit here
		if (ISSHADOWPOLYGON && polyAttr.PolygonID == 0)
			dstAttributeStencil=1;
		return;
	}
	
	//handle shadow polys
	if (ISSHADOWPOLYGON)
	{
		if (polyAttr.PolygonID == 0)
		{
			//shadow mask polygons only affect the stencil buffer, and then only when they fail depth test
			//if we made it here, the shadow mask polygon fragment needs to be trashed
			return;
		}
		else
		{
			//shadow color polygon conditions
			if (dstAttributeStencil == 0)
			{
				//draw only where stencil bit is set
				return;
			}
			if (dstAttributeOpaquePolyID == polyAttr.PolygonID)
			{
				//draw only when polygon ID differs
				//TODO: are we using the right dst polyID?
				return;
			}

			//once drawn, stencil bit is always cleared
			dstAttributeStencil = 0;
		}
	}

	//perspective-correct the colors
	r = max(0.0f, r * w);
	g = max(0.0f, g * w);
	b = max(0.0f, b * w);
	
	//this is a HACK:
	//we are being very sloppy with our interpolation precision right now
	//and rather than fix it, i just want to clamp it
	newDstColor32 = MakeFragmentColor(max<u8>(0x00, min<u32>(0x3F, u32floor(r))),
									  max<u8>(0x00, min<u32>(0x3F, u32floor(g))),
									  max<u8>(0x00, min<u32>(0x3F, u32floor(b))),
									  polyAttr.Alpha);
	
	//pixel shader
	this->_shade<ISSHADOWPOLYGON>((PolygonMode)polyAttr.Mode, newDstColor32, shaderOutput, invu * w, invv * w);
	
	// handle alpha test
	if ( shaderOutput.a == 0 ||
		(this->_softRender->currentRenderState->enableAlphaTest && shaderOutput.a <= this->_softRender->currentRenderState->alphaTestRef) )
	{
		return;
	}
	
	// write pixel values to the framebuffer
	isOpaquePixel = (shaderOutput.a == 0x1F);
	if (isOpaquePixel)
	{
		dstAttributeOpaquePolyID = polyAttr.PolygonID;
		dstAttributeTranslucentPolyID = kUnsetTranslucentPolyID;
		dstAttributeIsTranslucentPoly = isTranslucent;
		dstAttributeIsFogged = polyAttr.Fog_Enable;
		dstColor = shaderOutput;
		
		if (this->_smooth)
			this->_softRender->_coverage[fragmentIndex] = FULL_COVERAGE;
	}
	else
	{
		//dont overwrite pixels on translucent polys with the same polyids
		if (dstAttributeTranslucentPolyID == polyAttr.PolygonID)
			return;
		
		//originally we were using a test case of shadows-behind-trees in sm64ds
		//but, it looks bad in that game. this is actually correct
		//if this isnt correct, then complex shape cart shadows in mario kart don't work right
		dstAttributeTranslucentPolyID = polyAttr.PolygonID;
		
		//alpha blending and write color
		alphaBlend(dstColor, shaderOutput);
		
		dstAttributeIsFogged = (dstAttributeIsFogged && polyAttr.Fog_Enable);
	}
	
	dstAttributePolyFacing = (ISFRONTFACING) ? PolyFacing_Front : PolyFacing_Back;
	
	//depth writing
	if (isOpaquePixel || polyAttr.TranslucentDepthWrite_Enable)
		dstAttributeDepth = newDepth;
}

//DUO POCKET: the console snaps vertices to whole pixels. Two surfaces less than a pixel apart therefore get the same
//outline, and their depths only differ by what their vertices differ. We keep fractional positions, so the same pair
//differs by up to one pixel of slope: that is added to the margin of the "equal" test.
template<bool RENDERER>
void RasterizerUnit<RENDERER>::_SetEqualTolerance(const edge_fx_fl *pLeft, const edge_fx_fl *pRight, const float dzdx, const float dinvwdx, const size_t framebufferHeight)
{
	const float pixel = (float)framebufferHeight / (float)GPU_FRAMEBUFFER_NATIVE_HEIGHT;
	const float edgeSlope = (float)pLeft->XStep + ((float)pLeft->Numerator / (float)pLeft->Denominator);
	
	if (gfx3d.renderState.wbuffer)
	{
		const float w = 1.0f / max(1e-9f, min(pLeft->invw.curr, pRight->invw.curr));
		const float slope = (fabsf(dinvwdx) + fabsf(pLeft->invw.step - (dinvwdx * edgeSlope))) * w * w * 4096.0f * pixel;
		this->_equalTolerance = DEPTH_EQUALS_TEST_TOLERANCE + (s32)min(slope, 4096.0f);
	}
	else
	{
		const float slope = (fabsf(dzdx) + fabsf(pLeft->z.step - (dzdx * edgeSlope))) * 16777216.0f * pixel;
		this->_equalTolerance = DEPTH_EQUALS_TEST_TOLERANCE_Z + (s32)min(slope, 65536.0f);
	}
}

template<bool RENDERER>
FORCEINLINE void RasterizerUnit<RENDERER>::_NeedTolerance()
{
	if (this->_isToleranceKnown)
		return;
	
	const size_t framebufferHeight = this->_softRender->GetFramebufferHeight();
	this->_SetEqualTolerance(this->_toleranceEdges[0], this->_toleranceEdges[1], this->_toleranceSlope[0], this->_toleranceSlope[1], framebufferHeight);
	
	//what is left once the margin of the console is removed is the slope over one console pixel
	const float slope = (float)(this->_equalTolerance - ((gfx3d.renderState.wbuffer) ? DEPTH_EQUALS_TEST_TOLERANCE : DEPTH_EQUALS_TEST_TOLERANCE_Z));
	const float pixelSlope = slope * 1.5f * (float)GPU_FRAMEBUFFER_NATIVE_HEIGHT / (float)framebufferHeight;
	this->_surfaceTolerance = SURFACE_TOLERANCE + (s32)min(pixelSlope, this->_surfaceSlopeLimit);
	this->_isToleranceKnown = true;
}

//draws a single scanline
template<bool RENDERER> template<bool ISFRONTFACING, bool ISSHADOWPOLYGON, bool USELINEHACK>
FORCEINLINE void RasterizerUnit<RENDERER>::_drawscanline(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const size_t framebufferWidth, const size_t framebufferHeight, edge_fx_fl *pLeft, edge_fx_fl *pRight)
{
	const int XStart = pLeft->X;
	int width = pRight->X - XStart;

	// HACK: workaround for vertical/slant line poly
	if (USELINEHACK && width == 0)
	{
		int leftWidth = pLeft->XStep;
		if (pLeft->ErrorTerm + pLeft->Numerator >= pLeft->Denominator)
			leftWidth++;
		int rightWidth = pRight->XStep;
		if (pRight->ErrorTerm + pRight->Numerator >= pRight->Denominator)
			rightWidth++;
		width = max(1, max(abs(leftWidth), abs(rightWidth)));
	}

	//these are the starting values, taken from the left edge
	CACHE_ALIGN float coord[4] = {
		pLeft->u.curr,
		pLeft->v.curr,
		pLeft->z.curr,
		pLeft->invw.curr
	};
	
	CACHE_ALIGN float color[4] = {
		pLeft->color[0].curr,
		pLeft->color[1].curr,
		pLeft->color[2].curr,
		(float)polyAttr.Alpha / 31.0f
	};
	
	//our dx values are taken from the steps up until the right edge
	const float invWidth = 1.0f / (float)width;
	
	const CACHE_ALIGN float coord_dx[4] = {
		(pRight->u.curr - coord[0]) * invWidth,
		(pRight->v.curr - coord[1]) * invWidth,
		(pRight->z.curr - coord[2]) * invWidth,
		(pRight->invw.curr - coord[3]) * invWidth
	};
	
	const CACHE_ALIGN float color_dx[4] = {
		(pRight->color[0].curr - color[0]) * invWidth,
		(pRight->color[1].curr - color[1]) * invWidth,
		(pRight->color[2].curr - color[2]) * invWidth,
		0.0f * invWidth
	};

	size_t adr = (pLeft->Y*framebufferWidth)+XStart;

	//CONSIDER: in case some other math is wrong (shouldve been clipped OK), we might go out of bounds here.
	//better check the Y value.
	if (RENDERER && (pLeft->Y < 0 || pLeft->Y > (framebufferHeight - 1)))
	{
		printf("rasterizer rendering at y=%d! oops!\n",pLeft->Y);
		return;
	}
	if (!RENDERER && (pLeft->Y < 0 || pLeft->Y >= framebufferHeight))
	{
		printf("rasterizer rendering at y=%d! oops!\n",pLeft->Y);
		return;
	}

	int x = XStart;

	if (x < 0)
	{
		if (RENDERER && !USELINEHACK)
		{
			printf("rasterizer rendering at x=%d! oops!\n",x);
			return;
		}
		
		const float negativeX = (float)-x;
		
		coord[0] += coord_dx[0] * negativeX;
		coord[1] += coord_dx[1] * negativeX;
		coord[2] += coord_dx[2] * negativeX;
		coord[3] += coord_dx[3] * negativeX;
		
		color[0] += color_dx[0] * negativeX;
		color[1] += color_dx[1] * negativeX;
		color[2] += color_dx[2] * negativeX;
		color[3] += color_dx[3] * negativeX;
		
		adr += -x;
		width -= -x;
		x = 0;
	}
	if (x+width > framebufferWidth)
	{
		if (RENDERER && !USELINEHACK && framebufferWidth == GPU_FRAMEBUFFER_NATIVE_WIDTH)
		{
			printf("rasterizer rendering at x=%d! oops!\n",x+width-1);
			return;
		}
		width = framebufferWidth - x;
	}
	
	while (width-- > 0)
	{
		this->_pixel<ISFRONTFACING, ISSHADOWPOLYGON>(polyAttr, isTranslucent, adr, dstColor[adr], color[0], color[1], color[2], coord[0], coord[1], coord[2], 1.0f/coord[3]);
		adr++;
		x++;

		coord[0] += coord_dx[0];
		coord[1] += coord_dx[1];
		coord[2] += coord_dx[2];
		coord[3] += coord_dx[3];
		
		color[0] += color_dx[0];
		color[1] += color_dx[1];
		color[2] += color_dx[2];
		color[3] += color_dx[3];
	}
}

#ifdef ENABLE_SSE2

template<bool RENDERER> template<bool ISFRONTFACING, bool ISSHADOWPOLYGON>
FORCEINLINE void RasterizerUnit<RENDERER>::_pixel_SSE2(const POLYGON_ATTR polyAttr, const bool isTranslucent, const size_t fragmentIndex, FragmentColor &dstColor, const __m128 &srcColorf, float invu, float invv, float z, float w, const bool isCoverageKept)
{
	FragmentColor newDstColor32;
	FragmentColor shaderOutput;
	bool isOpaquePixel;
	
	u32 &dstAttributeDepth				= this->_softRender->_framebufferAttributes->depth[fragmentIndex];
	u8 &dstAttributeOpaquePolyID		= this->_softRender->_framebufferAttributes->opaquePolyID[fragmentIndex];
	u8 &dstAttributeTranslucentPolyID	= this->_softRender->_framebufferAttributes->translucentPolyID[fragmentIndex];
	u8 &dstAttributeStencil				= this->_softRender->_framebufferAttributes->stencil[fragmentIndex];
	u8 &dstAttributeIsFogged			= this->_softRender->_framebufferAttributes->isFogged[fragmentIndex];
	u8 &dstAttributeIsTranslucentPoly	= this->_softRender->_framebufferAttributes->isTranslucentPoly[fragmentIndex];
	u8 &dstAttributePolyFacing			= this->_softRender->_framebufferAttributes->polyFacing[fragmentIndex];
	
	// not sure about the w-buffer depth value: this value was chosen to make the skybox, castle window decals, and water level render correctly in SM64
	//
	// When using z-depth, be sure to test against the following test cases:
	// - The drawing of the overworld map in Dragon Quest IV
	// - The drawing of all units on the map in Advance Wars: Days of Ruin
	
	// Note that an IEEE-754 single-precision float uses a 23-bit significand. Therefore, we will multiply the
	// Z-depth by a 22-bit significand for safety.
	const u32 newDepth = (gfx3d.renderState.wbuffer) ? u32floor(w * 4096.0f) : u32floor(z * 4194303.0f) << 2;
	
	// run the depth test
	bool depthFail = false;
	
	if (polyAttr.DepthEqualTest_Enable)
	{
		// The EQUAL depth test is used if the polygon requests it. Note that the NDS doesn't perform
		// a true EQUAL test -- there is a set tolerance to it that makes it easier for pixels to
		// pass the depth test.
		const u32 minDepth = (u32)max<s32>(0x00000000, (s32)dstAttributeDepth - this->_equalTolerance);
		const u32 maxDepth = min<u32>(0x00FFFFFF, dstAttributeDepth + this->_equalTolerance);
		
		if (newDepth < minDepth || newDepth > maxDepth)
		{
			depthFail = true;
		}
	}
	else if ( (ISFRONTFACING && (dstAttributePolyFacing == PolyFacing_Back)) && (dstColor.a == 0x1F))
	{
		// The LEQUAL test is used in the special case where an incoming front-facing polygon's pixel
		// is to be drawn on top of a back-facing polygon's opaque pixel.
		//
		// Test case: The Customize status screen in Sands of Destruction requires this type of depth
		// test in order to correctly show the animating characters.
		if (newDepth > dstAttributeDepth)
		{
			depthFail = true;
		}
	}
	else
	{
		// The LESS depth test is the default type of depth test for all other conditions.
		if (newDepth >= dstAttributeDepth)
		{
			depthFail = true;
		}
	}
	
	if (depthFail)
	{
		//shadow mask polygons set stencil bit here
		if (ISSHADOWPOLYGON && polyAttr.PolygonID == 0)
			dstAttributeStencil=1;
		return;
	}
	
	//handle shadow polys
	if (ISSHADOWPOLYGON)
	{
		if (polyAttr.PolygonID == 0)
		{
			//shadow mask polygons only affect the stencil buffer, and then only when they fail depth test
			//if we made it here, the shadow mask polygon fragment needs to be trashed
			return;
		}
		else
		{
			//shadow color polygon conditions
			if (dstAttributeStencil == 0)
			{
				//draw only where stencil bit is set
				return;
			}
			if (dstAttributeOpaquePolyID == polyAttr.PolygonID)
			{
				//draw only when polygon ID differs
				//TODO: are we using the right dst polyID?
				return;
			}
			
			//once drawn, stencil bit is always cleared
			dstAttributeStencil = 0;
		}
	}
	
	//perspective-correct the colors
	const __m128 perspective = _mm_set_ps(31.0f, w, w, w);
	__m128 newColorf = _mm_add_ps( _mm_mul_ps(srcColorf, perspective), _mm_set_ps(0.5f, 0.0f, 0.0f, 0.0f) );
	newColorf = _mm_max_ps(newColorf, _mm_setzero_ps());
	
	__m128i cvtColor32 = TruncateFour(newColorf);
	cvtColor32 = _mm_min_epu8(cvtColor32, _mm_set_epi32(0x1F, 0x3F, 0x3F, 0x3F));
	cvtColor32 = _mm_packus_epi16(cvtColor32, _mm_setzero_si128());
	cvtColor32 = _mm_packus_epi16(cvtColor32, _mm_setzero_si128());
	
	newDstColor32.color = _mm_cvtsi128_si32(cvtColor32);
	
	//pixel shader
	this->_shade<ISSHADOWPOLYGON>((PolygonMode)polyAttr.Mode, newDstColor32, shaderOutput, invu * w, invv * w);
	
	// handle alpha test
	if ( shaderOutput.a == 0 || (this->_softRender->currentRenderState->enableAlphaTest && shaderOutput.a <= this->_softRender->currentRenderState->alphaTestRef) )
	{
		return;
	}
	
	// write pixel values to the framebuffer
	isOpaquePixel = (shaderOutput.a == 0x1F);
	if (isOpaquePixel)
	{
		dstAttributeOpaquePolyID = polyAttr.PolygonID;
		dstAttributeTranslucentPolyID = kUnsetTranslucentPolyID;
		dstAttributeIsTranslucentPoly = isTranslucent;
		dstAttributeIsFogged = polyAttr.Fog_Enable;
		dstColor = shaderOutput;
		
		if (!isCoverageKept && this->_smooth)
			this->_softRender->_coverage[fragmentIndex] = FULL_COVERAGE;
	}
	else
	{
		//dont overwrite pixels on translucent polys with the same polyids
		if (dstAttributeTranslucentPolyID == polyAttr.PolygonID)
			return;
		
		//originally we were using a test case of shadows-behind-trees in sm64ds
		//but, it looks bad in that game. this is actually correct
		//if this isnt correct, then complex shape cart shadows in mario kart don't work right
		dstAttributeTranslucentPolyID = polyAttr.PolygonID;
		
		//alpha blending and write color
		alphaBlend(dstColor, shaderOutput);
		
		dstAttributeIsFogged = (dstAttributeIsFogged && polyAttr.Fog_Enable);
	}
	
	dstAttributePolyFacing = (ISFRONTFACING) ? PolyFacing_Front : PolyFacing_Back;
	
	//depth writing
	if (isOpaquePixel || polyAttr.TranslucentDepthWrite_Enable)
		dstAttributeDepth = newDepth;
}

//DUO POCKET: when an edge crosses the pixel, what shows underneath has to be drawn on as well.
template<bool RENDERER> template<bool ISFRONTFACING, bool ISSHADOWPOLYGON>
FORCEINLINE void RasterizerUnit<RENDERER>::_fragment(const POLYGON_ATTR polyAttr, const bool isTranslucent, const size_t fragmentIndex, FragmentColor *dstColor, const __m128 &srcColorf, float invu, float invv, float z, float w)
{
	this->_pixel_SSE2<ISFRONTFACING, ISSHADOWPOLYGON>(polyAttr, isTranslucent, fragmentIndex, dstColor[fragmentIndex], srcColorf, invu, invv, z, w);
	
	if (this->_smooth && (this->_softRender->_coverage[fragmentIndex] != FULL_COVERAGE))
	{
		this->_pixel_SSE2<ISFRONTFACING, ISSHADOWPOLYGON>(polyAttr, isTranslucent, fragmentIndex + this->_softRender->_underOffset, this->_softRender->_colorUnder[fragmentIndex], srcColorf, invu, invv, z, w);
	}
}

#ifdef ENABLE_SSE4_1

//Four texture coordinates, along one direction: see SoftRasterizerTexture::GetRenderSamplerCoordinates
static FORCEINLINE __m128i WrapTexels(const __m128i texel, const bool isRepeated, const bool isFlipped, const s32 size)
{
	const __m128i last = _mm_set1_epi32(size - 1);
	
	if (!isRepeated)
		return _mm_max_epi32(_mm_setzero_si128(), _mm_min_epi32(texel, last));
	
	if (!isFlipped)
		return _mm_and_si128(texel, last);
	
	const __m128i all = _mm_set1_epi32((size * 2) - 1);
	const __m128i wrapped = _mm_and_si128(texel, all);
	return _mm_xor_si128(wrapped, _mm_and_si128(_mm_cmpgt_epi32(wrapped, last), all));
}

//Writes the bytes picked by the mask
static FORCEINLINE void WriteFour(u8 *dst, const u8 value, const u32 mask)
{
	const u32 four = (u32)value * 0x01010101;
	
	if (mask == 0xFFFFFFFF)
	{
		memcpy(dst, &four, 4);
	}
	else
	{
		u32 old;
		memcpy(&old, dst, 4);
		old = (old & ~mask) | (four & mask);
		memcpy(dst, &old, 4);
	}
}

#endif // ENABLE_SSE4_1

//DUO POCKET: most of the pixels of a scene lie inside plain opaque polygons. This draws them four at a time, with exactly the
//result of _pixel_SSE2. The hidden ones, which are numerous, cost nothing but a comparison.
//Moves "coord" and "color" forward, and returns the number of pixels done. The caller draws the last ones.
template<bool RENDERER> template<bool ISFRONTFACING, bool ISSMOOTH>
size_t RasterizerUnit<RENDERER>::_spanOpaque(const POLYGON_ATTR polyAttr, const size_t first, FragmentColor *dstColor, const size_t length, __m128 &coord, __m128 &color, const __m128 coordStep, const __m128 colorStep)
{
	size_t done = 0;
	
#ifdef ENABLE_SSE4_1
	const SoftRasterizerRenderer &render = *this->_softRender;
	
	if ( (length < 4) || (polyAttr.Mode != POLYGON_MODE_MODULATE) || (polyAttr.Alpha != 0x1F) || polyAttr.DepthEqualTest_Enable || render._enableFragmentSamplingHack )
		return 0;
	
	const FragmentAttributesBuffer &attr = *render._framebufferAttributes;
	u32 *const depthBuffer = attr.depth;
	u8 *const opaquePolyID = attr.opaquePolyID;
	u8 *const translucentPolyID = attr.translucentPolyID;
	u8 *const isTranslucentPoly = attr.isTranslucentPoly;
	u8 *const isFogged = attr.isFogged;
	u8 *const polyFacing = attr.polyFacing;
	const u8 *const coverage = (ISSMOOTH) ? render._coverage : NULL;
	
	const bool isWBuffer = (gfx3d.renderState.wbuffer != 0);
	const s32 alphaRef = (render.currentRenderState->enableAlphaTest) ? render.currentRenderState->alphaTestRef : 0;
	
	const SoftRasterizerTexture &texture = *this->_currentTexture;
	const bool isTextured = texture.IsSamplingEnabled();
	const u32 *const textureData = this->_currentTexture->GetRenderData();
	const s32 textureWidth = texture.GetRenderWidth();
	const s32 textureHeight = texture.GetRenderHeight();
	const __m128i textureShift = _mm_cvtsi32_si128(texture.GetRenderWidthShift());
	const u32 wrapMode = this->_textureWrapMode;
	const __m128 scaleS = _mm_set1_ps(this->_textureScaleS);
	const __m128 scaleT = _mm_set1_ps(this->_textureScaleT);
	const __m128 nudge = _mm_set1_ps(1.0f / 512.0f); // see _sample
	
	for (; done + 4 <= length; done += 4)
	{
		const size_t adr = first + done;
		const __m128 coord0 = coord, coord1 = _mm_add_ps(coord0, coordStep), coord2 = _mm_add_ps(coord1, coordStep), coord3 = _mm_add_ps(coord2, coordStep);
		const __m128 color0 = color, color1 = _mm_add_ps(color0, colorStep), color2 = _mm_add_ps(color1, colorStep), color3 = _mm_add_ps(color2, colorStep);
		coord = _mm_add_ps(coord3, coordStep);
		color = _mm_add_ps(color3, colorStep);
		
		const __m128 high0 = _mm_unpackhi_ps(coord0, coord1), high1 = _mm_unpackhi_ps(coord2, coord3); // z z 1/w 1/w
		const __m128 w = _mm_div_ps(_mm_set1_ps(1.0f), _mm_movehl_ps(high1, high0));
		
		bool isPlain = true;
		
		if (ISSMOOTH)
		{
			u32 four;
			memcpy(&four, coverage + adr, 4);
			isPlain = (four == (FULL_COVERAGE * 0x01010101));
		}
		
		if (isPlain)
		{
			const __m128i depth = (isWBuffer) ? TruncateFour(_mm_mul_ps(w, _mm_set1_ps(4096.0f))) : _mm_slli_epi32(TruncateFour(_mm_mul_ps(_mm_movelh_ps(high0, high1), _mm_set1_ps(4194303.0f))), 2);
			const __m128i oldDepth = _mm_loadu_si128((__m128i *)(depthBuffer + adr));
			const __m128i oldColor = _mm_loadu_si128((__m128i *)(dstColor + adr));
			__m128i isVisible = _mm_cmplt_epi32(depth, oldDepth);
			
			if (ISFRONTFACING)
			{
				const __m128i isEqual = _mm_cmpeq_epi32(depth, oldDepth);
				if (_mm_movemask_epi8(isEqual) != 0)
				{
					s32 four;
					memcpy(&four, polyFacing + adr, 4);
					const __m128i facing = _mm_cvtepu8_epi32(_mm_cvtsi32_si128(four));
					const __m128i isOverBack = _mm_and_si128(_mm_cmpeq_epi32(facing, _mm_set1_epi32(PolyFacing_Back)), _mm_cmpeq_epi32(_mm_srli_epi32(oldColor, 24), _mm_set1_epi32(0x1F)));
					isVisible = _mm_or_si128(isVisible, _mm_and_si128(isEqual, isOverBack));
				}
			}
			
			//out of range: a huge unsigned number for _pixel_SSE2
			isVisible = _mm_and_si128(isVisible, _mm_cmpgt_epi32(depth, _mm_set1_epi32(-1)));
			
			if (_mm_movemask_epi8(isVisible) == 0)
				continue;
			
			__m128i texel = _mm_set1_epi32(0x1F3F3F3F);
			
			if (isTextured)
			{
				const __m128 low0 = _mm_unpacklo_ps(coord0, coord1), low1 = _mm_unpacklo_ps(coord2, coord3); // u u v v
				const __m128 u = _mm_mul_ps(_mm_add_ps(_mm_mul_ps(_mm_movelh_ps(low0, low1), w), nudge), scaleS);
				const __m128 v = _mm_mul_ps(_mm_add_ps(_mm_mul_ps(_mm_movehl_ps(low1, low0), w), nudge), scaleT);
				const __m128i iu = WrapTexels(TruncateFour(_mm_floor_ps(u)), (wrapMode & 1) != 0, (wrapMode & 4) != 0, textureWidth);
				const __m128i iv = WrapTexels(TruncateFour(_mm_floor_ps(v)), (wrapMode & 2) != 0, (wrapMode & 8) != 0, textureHeight);
				const __m128i index = _mm_add_epi32(_mm_sll_epi32(iv, textureShift), iu);
				
				texel = _mm_setr_epi32(textureData[_mm_extract_epi32(index, 0)], textureData[_mm_extract_epi32(index, 1)], textureData[_mm_extract_epi32(index, 2)], textureData[_mm_extract_epi32(index, 3)]);
			}
			
			const __m128i alpha = _mm_srli_epi32(texel, 24);
			isVisible = _mm_and_si128(isVisible, _mm_cmpgt_epi32(alpha, _mm_set1_epi32(alphaRef)));
			
			if (_mm_movemask_epi8(isVisible) == 0)
				continue;
			
			if (_mm_movemask_epi8(_mm_andnot_si128(_mm_cmpeq_epi32(alpha, _mm_set1_epi32(0x1F)), isVisible)) == 0)
			{
				const __m128 zero = _mm_setzero_ps();
				const __m128i shade0 = TruncateFour(_mm_max_ps(_mm_mul_ps(color0, _mm_shuffle_ps(w, w, _MM_SHUFFLE(0, 0, 0, 0))), zero));
				const __m128i shade1 = TruncateFour(_mm_max_ps(_mm_mul_ps(color1, _mm_shuffle_ps(w, w, _MM_SHUFFLE(1, 1, 1, 1))), zero));
				const __m128i shade2 = TruncateFour(_mm_max_ps(_mm_mul_ps(color2, _mm_shuffle_ps(w, w, _MM_SHUFFLE(2, 2, 2, 2))), zero));
				const __m128i shade3 = TruncateFour(_mm_max_ps(_mm_mul_ps(color3, _mm_shuffle_ps(w, w, _MM_SHUFFLE(3, 3, 3, 3))), zero));
				const __m128i shadeLow  = _mm_min_epi16(_mm_packs_epi32(shade0, shade1), _mm_set1_epi16(0x3F));
				const __m128i shadeHigh = _mm_min_epi16(_mm_packs_epi32(shade2, shade3), _mm_set1_epi16(0x3F));
				const __m128i texelLow  = _mm_unpacklo_epi8(texel, _mm_setzero_si128());
				const __m128i texelHigh = _mm_unpackhi_epi8(texel, _mm_setzero_si128());
				
				//same as modulate_table: ((a+1) * (b+1) - 1) / 64
				const __m128i mixLow  = _mm_srli_epi16(_mm_add_epi16(_mm_add_epi16(_mm_mullo_epi16(shadeLow,  texelLow),  shadeLow),  texelLow),  6);
				const __m128i mixHigh = _mm_srli_epi16(_mm_add_epi16(_mm_add_epi16(_mm_mullo_epi16(shadeHigh, texelHigh), shadeHigh), texelHigh), 6);
				const __m128i mix = _mm_or_si128(_mm_and_si128(_mm_packus_epi16(mixLow, mixHigh), _mm_set1_epi32(0x00FFFFFF)), _mm_set1_epi32(0x1F000000));
				
				_mm_storeu_si128((__m128i *)(depthBuffer + adr), _mm_blendv_epi8(oldDepth, depth, isVisible));
				_mm_storeu_si128((__m128i *)(dstColor + adr), _mm_blendv_epi8(oldColor, mix, isVisible));
				
				const u32 mask = (u32)_mm_cvtsi128_si32(_mm_packs_epi16(_mm_packs_epi32(isVisible, isVisible), _mm_setzero_si128()));
				WriteFour(opaquePolyID + adr, polyAttr.PolygonID, mask);
				WriteFour(translucentPolyID + adr, kUnsetTranslucentPolyID, mask);
				WriteFour(isTranslucentPoly + adr, 0, mask);
				WriteFour(isFogged + adr, polyAttr.Fog_Enable, mask);
				WriteFour(polyFacing + adr, (ISFRONTFACING) ? PolyFacing_Front : PolyFacing_Back, mask);
				continue;
			}
		}
		
		//something else: one at a time
		CACHE_ALIGN float w_s[4], coord_s[4][4];
		_mm_store_ps(w_s, w);
		_mm_store_ps(coord_s[0], coord0);
		_mm_store_ps(coord_s[1], coord1);
		_mm_store_ps(coord_s[2], coord2);
		_mm_store_ps(coord_s[3], coord3);
		const __m128 color_s[4] = { color0, color1, color2, color3 };
		
		for (size_t i = 0; i < 4; i++)
		{
			if (!ISSMOOTH || (coverage[adr+i] == FULL_COVERAGE))
				this->_pixel_SSE2<ISFRONTFACING, false>(polyAttr, false, adr+i, dstColor[adr+i], color_s[i], coord_s[i][0], coord_s[i][1], coord_s[i][2], w_s[i], true);
			else
				this->_pixelSmooth<ISFRONTFACING>(polyAttr, false, true, adr+i, dstColor, FULL_COVERAGE, color_s[i], coord_s[i][0], coord_s[i][1], coord_s[i][2], w_s[i]);
		}
	}
#endif // ENABLE_SSE4_1
	
	return done;
}

//draws a single scanline
template<bool RENDERER> template<bool ISFRONTFACING, bool ISSHADOWPOLYGON, bool USELINEHACK>
FORCEINLINE void RasterizerUnit<RENDERER>::_drawscanline_SSE2(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const size_t framebufferWidth, const size_t framebufferHeight, edge_fx_fl *pLeft, edge_fx_fl *pRight)
{
	const int XStart = pLeft->X;
	int width = pRight->X - XStart;
	
	// HACK: workaround for vertical/slant line poly
	if (USELINEHACK && width == 0)
	{
		int leftWidth = pLeft->XStep;
		if (pLeft->ErrorTerm + pLeft->Numerator >= pLeft->Denominator)
			leftWidth++;
		int rightWidth = pRight->XStep;
		if (pRight->ErrorTerm + pRight->Numerator >= pRight->Denominator)
			rightWidth++;
		width = max(1, max(abs(leftWidth), abs(rightWidth)));
	}
	
	//these are the starting values, taken from the left edge
	__m128 coord = _mm_setr_ps(pLeft->u.curr,
							   pLeft->v.curr,
							   pLeft->z.curr,
							   pLeft->invw.curr);
	
	__m128 color = _mm_setr_ps(pLeft->color[0].curr,
							   pLeft->color[1].curr,
							   pLeft->color[2].curr,
							   (float)polyAttr.Alpha / 31.0f);
	
	//our dx values are taken from the steps up until the right edge
	//DUO POCKET: the edges give their values at their exact, fractional x-position. Start from the first pixel column
	//instead, so that coplanar surfaces get the same depth whatever their outline is.
	float exactWidth = (float)width;
	float leftPrestep = 0.0f;
	if ((pRight->X > XStart) && !this->_softRender->_isNativePosition)
	{
		leftPrestep = 1.0f - ((float)(pLeft->ErrorTerm + 1) / (float)pLeft->Denominator);
		exactWidth += leftPrestep - (1.0f - ((float)(pRight->ErrorTerm + 1) / (float)pRight->Denominator));
	}
	
	const __m128 invWidth = _mm_set1_ps(1.0f / exactWidth);
	const __m128 coord_dx = _mm_mul_ps(_mm_setr_ps(pRight->u.curr - pLeft->u.curr, pRight->v.curr - pLeft->v.curr, pRight->z.curr - pLeft->z.curr, pRight->invw.curr - pLeft->invw.curr), invWidth);
	const __m128 color_dx = _mm_mul_ps(_mm_setr_ps(pRight->color[0].curr - pLeft->color[0].curr, pRight->color[1].curr - pLeft->color[1].curr, pRight->color[2].curr - pLeft->color[2].curr, 0.0f), invWidth);
	
	if (polyAttr.DepthEqualTest_Enable)
	{
		CACHE_ALIGN float slope_dx[4];
		_mm_store_ps(slope_dx, coord_dx);
		this->_SetEqualTolerance(pLeft, pRight, slope_dx[2], slope_dx[3], framebufferHeight);
	}
	
	coord = _mm_add_ps(coord, _mm_mul_ps(coord_dx, _mm_set1_ps(leftPrestep)));
	color = _mm_add_ps(color, _mm_mul_ps(color_dx, _mm_set1_ps(leftPrestep)));
	
	size_t adr = (pLeft->Y*framebufferWidth)+XStart;
	
	//CONSIDER: in case some other math is wrong (shouldve been clipped OK), we might go out of bounds here.
	//better check the Y value.
	if (RENDERER && (pLeft->Y < 0 || pLeft->Y > (framebufferHeight - 1)))
	{
		printf("rasterizer rendering at y=%d! oops!\n",pLeft->Y);
		return;
	}
	if (!RENDERER && (pLeft->Y < 0 || pLeft->Y >= framebufferHeight))
	{
		printf("rasterizer rendering at y=%d! oops!\n",pLeft->Y);
		return;
	}
	
	int x = XStart;
	
	if (x < 0)
	{
		if (RENDERER && !USELINEHACK)
		{
			printf("rasterizer rendering at x=%d! oops!\n",x);
			return;
		}
		
		const __m128 negativeX = _mm_cvtepi32_ps(_mm_set1_epi32(-x));
		coord = _mm_add_ps(coord, _mm_mul_ps(coord_dx, negativeX));
		color = _mm_add_ps(color, _mm_mul_ps(color_dx, negativeX));
		
		adr += -x;
		width -= -x;
		x = 0;
	}
	if (x+width > framebufferWidth)
	{
		if (RENDERER && !USELINEHACK && framebufferWidth == GPU_FRAMEBUFFER_NATIVE_WIDTH)
		{
			printf("rasterizer rendering at x=%d! oops!\n",x+width-1);
			return;
		}
		width = framebufferWidth - x;
	}
	
	CACHE_ALIGN float coord_s[4];
	
	if (!ISSHADOWPOLYGON && !isTranslucent && !this->_smooth && (width >= 4))
	{
		const size_t done = this->_spanOpaque<ISFRONTFACING, false>(polyAttr, adr, dstColor, width, coord, color, coord_dx, color_dx);
		adr += done;
		x += done;
		width -= done;
	}
	
	while (width-- > 0)
	{
		_mm_store_ps(coord_s, coord);
		
		this->_fragment<ISFRONTFACING, ISSHADOWPOLYGON>(polyAttr, isTranslucent, adr, dstColor, color, coord_s[0], coord_s[1], coord_s[2], 1.0f/coord_s[3]);
		adr++;
		x++;
		
		coord = _mm_add_ps(coord, coord_dx);
		color = _mm_add_ps(color, color_dx);
	}
}

#endif // ENABLE_SSE2

//runs several scanlines, until an edge is finished
template<bool RENDERER> template<bool SLI, bool ISFRONTFACING, bool ISSHADOWPOLYGON, bool USELINEHACK>
void RasterizerUnit<RENDERER>::_runscanlines(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const size_t framebufferWidth, const size_t framebufferHeight, const bool isHorizontal, edge_fx_fl *left, edge_fx_fl *right)
{
	//oh lord, hack city for edge drawing

	//do not overstep either of the edges
	int Height = min(left->Height,right->Height);
	bool first = true;

	//HACK: special handling for horizontal line poly
	if ( USELINEHACK && (left->Height == 0) && (right->Height == 0) && (left->Y < framebufferHeight) && (left->Y >= 0) )
	{
		const bool draw = ( !SLI || ((left->Y >= this->_SLI_startLine) && (left->Y < this->_SLI_endLine)) );
		if (draw)
		{
#ifdef ENABLE_SSE2
			this->_drawscanline_SSE2<ISFRONTFACING, ISSHADOWPOLYGON, USELINEHACK>(polyAttr, isTranslucent, dstColor, framebufferWidth, framebufferHeight, left, right);
#else
			this->_drawscanline<ISFRONTFACING, ISSHADOWPOLYGON, USELINEHACK>(polyAttr, isTranslucent, dstColor, framebufferWidth, framebufferHeight, left, right);
#endif
		}
	}

	while (Height--)
	{
		const bool draw = ( !SLI || ((left->Y >= this->_SLI_startLine) && (left->Y < this->_SLI_endLine)) );
		if (draw)
		{
#ifdef ENABLE_SSE2
			this->_drawscanline_SSE2<ISFRONTFACING, ISSHADOWPOLYGON, USELINEHACK>(polyAttr, isTranslucent, dstColor, framebufferWidth, framebufferHeight, left, right);
#else
			this->_drawscanline<ISFRONTFACING, ISSHADOWPOLYGON, USELINEHACK>(polyAttr, isTranslucent, dstColor, framebufferWidth, framebufferHeight, left, right);
#endif
		}
		
		const int xl = left->X;
		const int xr = right->X;
		const int y = left->Y;
		left->Step();
		right->Step();

		if (!RENDERER && _debug_thisPoly)
		{
			//debug drawing
			bool top = (isHorizontal && first);
			bool bottom = (!Height && isHorizontal);
			if (Height || top || bottom)
			{
				if (draw)
				{
					int nxl = left->X;
					int nxr = right->X;
					if (top)
					{
						int xs = min(xl,xr);
						int xe = max(xl,xr);
						for (int x = xs; x <= xe; x++)
						{
							int adr = (y*framebufferWidth)+x;
							dstColor[adr].r = 63;
							dstColor[adr].g = 0;
							dstColor[adr].b = 0;
						}
					}
					else if (bottom)
					{
						int xs = min(xl,xr);
						int xe = max(xl,xr);
						for (int x = xs; x <= xe; x++)
						{
							int adr = (y*framebufferWidth)+x;
							dstColor[adr].r = 63;
							dstColor[adr].g = 0;
							dstColor[adr].b = 0;
						}
					}
					else
					{
						int xs = min(xl,nxl);
						int xe = max(xl,nxl);
						for (int x = xs; x <= xe; x++)
						{
							int adr = (y*framebufferWidth)+x;
							dstColor[adr].r = 63;
							dstColor[adr].g = 0;
							dstColor[adr].b = 0;
						}
						xs = min(xr,nxr);
						xe = max(xr,nxr);
						for (int x = xs; x <= xe; x++)
						{
							int adr = (y*framebufferWidth)+x;
							dstColor[adr].r = 63;
							dstColor[adr].g = 0;
							dstColor[adr].b = 0;
						}
					}

				}
			}
			first = false;
		}
	}
}


//rotates verts counterclockwise
template<bool RENDERER> template<int TYPE>
FORCEINLINE void RasterizerUnit<RENDERER>::_rot_verts()
{
	#define ROTSWAP(X) if(TYPE>X) swap(this->_verts[X-1],this->_verts[X]);
	ROTSWAP(1); ROTSWAP(2); ROTSWAP(3); ROTSWAP(4);
	ROTSWAP(5); ROTSWAP(6); ROTSWAP(7); ROTSWAP(8); ROTSWAP(9);
}

//rotate verts until vert0.y is minimum, and then vert0.x is minimum in case of ties
//this is a necessary precondition for our shape engine
template<bool RENDERER> template<bool ISFRONTFACING, int TYPE>
void RasterizerUnit<RENDERER>::_sort_verts()
{
	//if the verts are backwards, reorder them first
	//
	// At least... that's what the last comment says. But historically, we've
	// always been using front-facing polygons the entire time, and so the
	// comment should actually read, "if the verts are front-facing, reorder
	// them first". So what is the real behavior for this? - rogerman, 2018/08/01
	if (ISFRONTFACING)
		for (size_t i = 0; i < TYPE/2; i++)
			swap(this->_verts[i],this->_verts[TYPE-i-1]);

	for (;;)
	{
		//this was the only way we could get this to unroll
		#define CHECKY(X) if(TYPE>X) if(this->_verts[0]->y > this->_verts[X]->y) goto doswap;
		CHECKY(1); CHECKY(2); CHECKY(3); CHECKY(4);
		CHECKY(5); CHECKY(6); CHECKY(7); CHECKY(8); CHECKY(9);
		break;
		
	doswap:
		this->_rot_verts<TYPE>();
	}
	
	while (this->_verts[0]->y == this->_verts[1]->y && this->_verts[0]->x > this->_verts[1]->x)
	{
		this->_rot_verts<TYPE>();
		// hack for VC++ 2010 (bug in compiler optimization?)
		// freeze on 3D
		// TODO: study it
		#ifdef SLEEP_HACK_2011
			Sleep(0); // nop
		#endif
	}
	
}

template<bool RENDERER> template<bool ISFRONTFACING>
bool RasterizerUnit<RENDERER>::_sort_verts(const int type)
{
	switch (type)
	{
		case 3: this->_sort_verts<ISFRONTFACING, 3>(); break;
		case 4: this->_sort_verts<ISFRONTFACING, 4>(); break;
		case 5: this->_sort_verts<ISFRONTFACING, 5>(); break;
		case 6: this->_sort_verts<ISFRONTFACING, 6>(); break;
		case 7: this->_sort_verts<ISFRONTFACING, 7>(); break;
		case 8: this->_sort_verts<ISFRONTFACING, 8>(); break;
		case 9: this->_sort_verts<ISFRONTFACING, 9>(); break;
		case 10: this->_sort_verts<ISFRONTFACING, 10>(); break;
		default: printf("skipping type %d\n", type); return false;
	}
	
	return true;
}

//This function can handle any convex N-gon up to octagons
//verts must be clockwise.
//I didnt reference anything for this algorithm but it seems like I've seen it somewhere before.
//Maybe it is like crow's algorithm
template<bool RENDERER> template<bool SLI, bool ISFRONTFACING, bool ISSHADOWPOLYGON, bool USELINEHACK>
void RasterizerUnit<RENDERER>::_shape_engine(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const size_t framebufferWidth, const size_t framebufferHeight, int type)
{
	bool failure = false;

	if (!this->_sort_verts<ISFRONTFACING>(type))
		return;

	//we are going to step around the polygon in both directions starting from vert 0.
	//right edges will be stepped over clockwise and left edges stepped over counterclockwise.
	//these variables track that stepping, but in order to facilitate wrapping we start extra high
	//for the counter we're decrementing.
	int lv = type, rv = 0;

	const bool isNative = this->_softRender->_isNativePosition;
	edge_fx_fl left, right;
	bool step_left = true, step_right = true;
	for (;;)
	{
		//generate new edges if necessary. we must avoid regenerating edges when they are incomplete
		//so that they can be continued on down the shape
		assert(rv != type);
		int _lv = (lv == type) ? 0 : lv; //make sure that we ask for vert 0 when the variable contains the starting value
		if (step_left) left = edge_fx_fl(_lv,lv-1,(VERT**)&this->_verts, failure, isNative);
		if (step_right) right = edge_fx_fl(rv,rv+1,(VERT**)&this->_verts, failure, isNative);
		step_left = step_right = false;

		//handle a failure in the edge setup due to nutty polys
		if (failure)
			return;

		const bool isHorizontal = (left.Y == right.Y);
		this->_runscanlines<SLI, ISFRONTFACING, ISSHADOWPOLYGON, USELINEHACK>(polyAttr, isTranslucent, dstColor, framebufferWidth, framebufferHeight, isHorizontal, &left, &right);
		
		//if we ran out of an edge, step to the next one
		if (right.Height == 0)
		{
			step_right = true;
			rv++;
		}
		if (left.Height == 0)
		{
			step_left = true;
			lv--;
		}

		//this is our completion condition: when our stepped edges meet in the middle
		if (lv <= rv+1) break;
	}
}

//DUO POCKET: smooth edges.
//
//When a game asks for it, the console smooths the edges of opaque polygons. A pixel crossed by an edge keeps two colors:
//its own, along with the part of the pixel that is really covered, and the color underneath. Both are mixed once the whole
//scene is drawn.
//
//The covered part is computed exactly here. Polygons of a same surface that meet inside a pixel add up, so that the inside
//of a model never lets its background through, and slivers seen edge-on fade away instead of leaving stray dots.

//One side of a polygon, followed row by row from its top vertex to its bottom one.
struct SmoothSide
{
	const float *x;
	const float *y;
	int vertex, next, step, count, bottom;
	float slope;
	
	struct Part
	{
		float x0, x1, top, height, inverse;
	} part[MAX_CLIPPED_VERTS];
	
	int partCount;
	float low, high, height;
	
	void start(const float *newX, const float *newY, const int newCount, const int newTop, const int newBottom, const int newStep)
	{
		x = newX;
		y = newY;
		count = newCount;
		bottom = newBottom;
		step = newStep;
		vertex = newTop;
		this->_follow();
	}
	
	void setRow(const float top)
	{
		const float end = top + 1.0f;
		
		partCount = 0;
		low = 65536.0f;
		high = -65536.0f;
		height = 0.0f;
		
		while (vertex != bottom)
		{
			const float y0 = y[vertex];
			const float y1 = y[next];
			
			if ((y1 > top) && (y1 > y0))
			{
				if (y0 >= end)
					return;
				
				Part &p = part[partCount++];
				const float a = max(y0, top), b = min(y1, end);
				p.x0 = x[vertex] + ((a - y0) * slope);
				p.x1 = x[vertex] + ((b - y0) * slope);
				p.top = a;
				p.height = b - a;
				p.inverse = (fabsf(p.x1 - p.x0) > 0.001f) ? p.height / (p.x1 - p.x0) : 0.0f;
				low = min(low, min(p.x0, p.x1));
				high = max(high, max(p.x0, p.x1));
				height += p.height;
				
				if (y1 > end)
					return;
			}
			
			vertex = next;
			this->_follow();
		}
	}
	
	//part of the pixel that lies on the left of this side
	FORCEINLINE float areaOnLeft(const float px) const
	{
		if (px >= high)
			return 0.0f;
		if ((px + 1.0f) <= low)
			return height;
		
		float area = 0.0f;
		
		for (int i = 0; i < partCount; i++)
		{
			const Part &p = part[i];
			const float u0 = p.x0 - px, u1 = p.x1 - px;
			
			if (p.inverse != 0.0f)
				area += (_ramp(u1) - _ramp(u0)) * p.inverse;
			else
				area += min(1.0f, max(0.0f, (u0 + u1) * 0.5f)) * p.height;
		}
		
		return area;
	}
	
	//point of this side closest to a column of the row
	const Part& pointNear(const float px, float &outX, float &outY) const
	{
		int best = 0;
		float distance = 65536.0f;
		
		for (int i = 0; i < partCount; i++)
		{
			const float d = max(min(part[i].x0, part[i].x1) - px, px - max(part[i].x0, part[i].x1));
			if (d < distance)
			{
				distance = d;
				best = i;
			}
		}
		
		const Part &p = part[best];
		const float width = p.x1 - p.x0;
		const float t = (p.inverse != 0.0f) ? min(1.0f, max(0.0f, (px - p.x0) / width)) : 0.5f;
		outX = p.x0 + (t * width);
		outY = p.top + (t * p.height);
		return p;
	}
	
private:
	FORCEINLINE void _follow()
	{
		next = vertex + step;
		if (next >= count) next = 0;
		else if (next < 0) next = count - 1;
		
		const float dy = y[next] - y[vertex];
		slope = (dy > 0.0f) ? (x[next] - x[vertex]) / dy : 0.0f;
	}
	
	static FORCEINLINE float _ramp(const float u)
	{
		return (u <= 0.0f) ? 0.0f : ((u < 1.0f) ? 0.5f * u * u : u - 0.5f);
	}
};

//Colors and depth of a polygon at any point of its surface. They are linear on screen, as long as they are divided by w.
struct SmoothPlane
{
	float x, y;
	__m128 coord, coordX, coordY, coordLow, coordHigh, texLow, texHigh;
	__m128 color, colorX, colorY, colorLow, colorHigh;
	
	void set(const VERT * const *verts, const float *vx, const float *vy, const int count, const float alpha)
	{
		__m128 c[MAX_CLIPPED_VERTS], k[MAX_CLIPPED_VERTS];
		float best = 0.0f;
		int b = 1;
		
		for (int i = 0; i < count; i++)
		{
			c[i] = _mm_setr_ps(verts[i]->u, verts[i]->v, verts[i]->z, 1.0f / verts[i]->w);
			k[i] = _mm_setr_ps(verts[i]->fcolor[0], verts[i]->fcolor[1], verts[i]->fcolor[2], alpha);
			coordLow  = (i == 0) ? c[i] : _mm_min_ps(coordLow, c[i]);
			coordHigh = (i == 0) ? c[i] : _mm_max_ps(coordHigh, c[i]);
			const __m128 tex = _mm_mul_ps(c[i], _mm_set1_ps(verts[i]->w));
			texLow    = (i == 0) ? tex  : _mm_min_ps(texLow, tex);
			texHigh   = (i == 0) ? tex  : _mm_max_ps(texHigh, tex);
			colorLow  = (i == 0) ? k[i] : _mm_min_ps(colorLow, k[i]);
			colorHigh = (i == 0) ? k[i] : _mm_max_ps(colorHigh, k[i]);
		}
		
		for (int i = 1; i + 1 < count; i++)
		{
			const float cross = ((vx[i] - vx[0]) * (vy[i+1] - vy[0])) - ((vx[i+1] - vx[0]) * (vy[i] - vy[0]));
			if (fabsf(cross) > fabsf(best))
			{
				best = cross;
				b = i;
			}
		}
		
		//stay a little inside the piece of texture that is used: right on its border, the next texel would be picked
		const __m128 margin = _mm_min_ps(_mm_set1_ps(1.0f / 16.0f), _mm_mul_ps(_mm_sub_ps(texHigh, texLow), _mm_set1_ps(0.5f)));
		texLow  = _mm_add_ps(texLow, margin);
		texHigh = _mm_sub_ps(texHigh, margin);
		
		x = vx[0];
		y = vy[0];
		coord = c[0];
		color = k[0];
		
		const float inverse = (fabsf(best) > 0.0001f) ? 1.0f / best : 0.0f;
		const __m128 bx = _mm_set1_ps((vx[b] - vx[0]) * inverse),   by = _mm_set1_ps((vy[b] - vy[0]) * inverse);
		const __m128 cx = _mm_set1_ps((vx[b+1] - vx[0]) * inverse), cy = _mm_set1_ps((vy[b+1] - vy[0]) * inverse);
		const __m128 cb = _mm_sub_ps(c[b], c[0]), cc = _mm_sub_ps(c[b+1], c[0]), kb = _mm_sub_ps(k[b], k[0]), kc = _mm_sub_ps(k[b+1], k[0]);
		coordX = _mm_sub_ps(_mm_mul_ps(cb, cy), _mm_mul_ps(cc, by));
		coordY = _mm_sub_ps(_mm_mul_ps(cc, bx), _mm_mul_ps(cb, cx));
		colorX = _mm_sub_ps(_mm_mul_ps(kb, cy), _mm_mul_ps(kc, by));
		colorY = _mm_sub_ps(_mm_mul_ps(kc, bx), _mm_mul_ps(kb, cx));
	}
	
	//quads may be bent: never leave the range of the vertices
	FORCEINLINE void at(const float px, const float py, __m128 &outCoord, __m128 &outColor) const
	{
		const __m128 dx = _mm_set1_ps(px - x), dy = _mm_set1_ps(py - y);
		outCoord = _mm_add_ps(coord, _mm_add_ps(_mm_mul_ps(coordX, dx), _mm_mul_ps(coordY, dy)));
		outColor = _mm_add_ps(color, _mm_add_ps(_mm_mul_ps(colorX, dx), _mm_mul_ps(colorY, dy)));
		outCoord = _mm_min_ps(coordHigh, _mm_max_ps(coordLow, outCoord));
		outColor = _mm_min_ps(colorHigh, _mm_max_ps(colorLow, outColor));
		
		const __m128 invw = _mm_shuffle_ps(outCoord, outCoord, _MM_SHUFFLE(3, 3, 3, 3));
		const __m128 tex = _mm_mul_ps(_mm_min_ps(texHigh, _mm_max_ps(texLow, _mm_div_ps(outCoord, invw))), invw);
		outCoord = _mm_shuffle_ps(tex, outCoord, _MM_SHUFFLE(3, 2, 1, 0)); // u and v only
	}
};

static FORCEINLINE FragmentColor SmoothMix(const FragmentColor a, const u32 weightA, const FragmentColor b, const u32 weightB)
{
	if ((a.a & b.a) == 0x1F)
	{
		//solid colors, by far the most common case
		const u32 sum = weightA + weightB, scale = inverse_table[sum & 63], half = sum >> 1;
		FragmentColor solid;
		solid.r = (((a.r * weightA) + (b.r * weightB) + half) * scale) >> 16;
		solid.g = (((a.g * weightA) + (b.g * weightB) + half) * scale) >> 16;
		solid.b = (((a.b * weightA) + (b.b * weightB) + half) * scale) >> 16;
		solid.a = 0x1F;
		return solid;
	}
	
	//a color without alpha is empty: it has no say in the mix
	const u32 wa = weightA * a.a, wb = weightB * b.a, total = wa + wb;
	if (total == 0)
		return a;
	
	const u32 half = total >> 1;
	FragmentColor mixed;
	mixed.r = ((a.r * wa) + (b.r * wb) + half) / total;
	mixed.g = ((a.g * wa) + (b.g * wb) + half) / total;
	mixed.b = ((a.b * wa) + (b.b * wb) + half) / total;
	mixed.a = (total + ((weightA + weightB) >> 1)) / (weightA + weightB);
	return mixed;
}

//Two parts of a same surface. Each one is rounded: do not let that leave a gap.
static FORCEINLINE u32 SmoothSum(const u32 a, const u32 b)
{
	return ((a + b) >= (FULL_COVERAGE - 1)) ? FULL_COVERAGE : a + b;
}

template<bool RENDERER>
FORCEINLINE bool RasterizerUnit<RENDERER>::_shadeSmooth(const POLYGON_ATTR polyAttr, const __m128 &srcColorf, const float invu, const float invv, const float w, FragmentColor &out)
{
	//same steps as _pixel_SSE2
	const __m128 perspective = _mm_set_ps(31.0f, w, w, w);
	__m128 newColorf = _mm_add_ps( _mm_mul_ps(srcColorf, perspective), _mm_set_ps(0.5f, 0.0f, 0.0f, 0.0f) );
	newColorf = _mm_max_ps(newColorf, _mm_setzero_ps());
	
	__m128i cvtColor32 = TruncateFour(newColorf);
	cvtColor32 = _mm_min_epu8(cvtColor32, _mm_set_epi32(0x1F, 0x3F, 0x3F, 0x3F));
	cvtColor32 = _mm_packus_epi16(cvtColor32, _mm_setzero_si128());
	cvtColor32 = _mm_packus_epi16(cvtColor32, _mm_setzero_si128());
	
	FragmentColor vertexColor;
	vertexColor.color = _mm_cvtsi128_si32(cvtColor32);
	
	this->_shade<false>((PolygonMode)polyAttr.Mode, vertexColor, out, invu * w, invv * w);
	
	return !( (out.a == 0) || (this->_softRender->currentRenderState->enableAlphaTest && (out.a <= this->_softRender->currentRenderState->alphaTestRef)) );
}

template<bool RENDERER> template<bool ISFRONTFACING>
FORCEINLINE void RasterizerUnit<RENDERER>::_writeSmooth(const POLYGON_ATTR polyAttr, const size_t index, FragmentColor &dst, const FragmentColor color, const u32 depth, const u32 coverage, const bool isTranslucent)
{
	FragmentAttributesBuffer &attr = *this->_softRender->_framebufferAttributes;
	
	dst = color;
	attr.depth[index] = depth;
	attr.opaquePolyID[index] = polyAttr.PolygonID;
	attr.translucentPolyID[index] = kUnsetTranslucentPolyID;
	attr.isTranslucentPoly[index] = isTranslucent;
	attr.isFogged[index] = polyAttr.Fog_Enable;
	attr.polyFacing[index] = (ISFRONTFACING) ? PolyFacing_Front : PolyFacing_Back;
	this->_softRender->_coverage[index] = coverage;
}

//What the pixel shows so far goes underneath.
template<bool RENDERER>
FORCEINLINE void RasterizerUnit<RENDERER>::_pushUnder(const size_t adr, const FragmentColor color)
{
	SoftRasterizerRenderer &render = *this->_softRender;
	FragmentAttributesBuffer &attr = *render._framebufferAttributes;
	const size_t under = adr + render._underOffset;
	
	render._colorUnder[adr] = color;
	attr.depth[under] = attr.depth[adr];
	attr.opaquePolyID[under] = attr.opaquePolyID[adr];
	attr.translucentPolyID[under] = attr.translucentPolyID[adr];
	attr.stencil[under] = attr.stencil[adr];
	attr.isFogged[under] = attr.isFogged[adr];
	attr.isTranslucentPoly[under] = attr.isTranslucentPoly[adr];
	attr.polyFacing[under] = attr.polyFacing[adr];
	render._coverage[under] = render._coverage[adr];
}

//Draws one pixel of a polygon that covers it in part, or that lands on a pixel already crossed by an edge.
//"isSampled" is set for the pixels that get drawn without smoothing.
template<bool RENDERER> template<bool ISFRONTFACING>
void RasterizerUnit<RENDERER>::_pixelSmooth(const POLYGON_ATTR polyAttr, const bool isTranslucent, const bool isSampled, const size_t adr, FragmentColor *dstColor, const u32 coverage, const __m128 &srcColorf, const float invu, const float invv, const float z, const float w)
{
	SoftRasterizerRenderer &render = *this->_softRender;
	FragmentAttributesBuffer &attr = *render._framebufferAttributes;
	const size_t under = adr + render._underOffset;
	
	const u32 depth = (gfx3d.renderState.wbuffer) ? u32floor(w * 4096.0f) : u32floor(z * 4194303.0f) << 2;
	const u32 topCoverage = render._coverage[adr];
	const u32 topDepth = attr.depth[adr];
	const s32 behind = (s32)depth - (s32)topDepth;
	FragmentColor color;
	
	if (isTranslucent)
	{
		if (!this->_shadeSmooth(polyAttr, srcColorf, invu, invv, w, color))
			return;
		
		if (color.a != 0x1F)
		{
			//Only solid colors get smooth edges. Next to one of them however, a translucent polygon has to fill what is left
			//of the pixel, or the background would show between the two.
			if (isSampled)
				this->_pixel_SSE2<ISFRONTFACING, false>(polyAttr, true, adr, dstColor[adr], srcColorf, invu, invv, z, w);
			if (topCoverage != FULL_COVERAGE)
				this->_pixel_SSE2<ISFRONTFACING, false>(polyAttr, true, under, render._colorUnder[adr], srcColorf, invu, invv, z, w);
			
			return;
		}
	}
	
	if ((topCoverage == FULL_COVERAGE) && !polyAttr.DepthEqualTest_Enable)
	{
		const bool isLessEqual = ISFRONTFACING && (attr.polyFacing[adr] == PolyFacing_Back) && (dstColor[adr].a == 0x1F);
		if ((isLessEqual) ? (behind > 0) : (behind >= 0))
			return;
		
		if (!this->_shadeSmooth(polyAttr, srcColorf, invu, invv, w, color))
			return;
		
		if (coverage != FULL_COVERAGE)
		{
			this->_pushUnder(adr, dstColor[adr]);
			render._isOutlineKept[adr] = isSampled;
		}
		
		this->_writeSmooth<ISFRONTFACING>(polyAttr, adr, dstColor[adr], color, depth, coverage, isTranslucent);
		return;
	}
	
	this->_NeedTolerance();
	const bool isSameSurface = (abs(behind) <= this->_surfaceTolerance);
	
	if (polyAttr.DepthEqualTest_Enable)
	{
		//A picture lying on a surface: the outline stays the one of the surface, only its color changes.
		const bool isUnder = (abs(behind) > this->_equalTolerance);
		
		if (isUnder && ((topCoverage == FULL_COVERAGE) || (abs((s32)depth - (s32)attr.depth[under]) > this->_equalTolerance)))
			return;
		
		if (!this->_shadeSmooth(polyAttr, srcColorf, invu, invv, w, color))
			return;
		
		const size_t index = (isUnder) ? under : adr;
		FragmentColor &dst = (isUnder) ? render._colorUnder[adr] : dstColor[adr];
		const u32 surface = render._coverage[index];
		
		if (coverage < surface)
			color = SmoothMix(color, coverage, dst, surface - coverage);
		
		if ((coverage * 2) >= surface)
			this->_writeSmooth<ISFRONTFACING>(polyAttr, index, dst, color, depth, surface, isTranslucent);
		else
			dst = color;
		
		return;
	}
	
	if (isSameSurface && (coverage != FULL_COVERAGE) && (attr.polyFacing[adr] != ((ISFRONTFACING) ? PolyFacing_Front : PolyFacing_Back)))
	{
		//the front and the back of an object meet on its outline, where they cover the same part of the pixel
		render._isOutlineKept[adr] |= isSampled;
		
		if (behind >= 0)
		{
			render._coverage[adr] = max(topCoverage, coverage);
			return;
		}
		
		if (!this->_shadeSmooth(polyAttr, srcColorf, invu, invv, w, color))
			return;
		
		this->_writeSmooth<ISFRONTFACING>(polyAttr, adr, dstColor[adr], color, depth, max(topCoverage, coverage), isTranslucent);
		return;
	}
	else if (isSameSurface && (coverage != FULL_COVERAGE))
	{
		//another part of the same surface: they share the pixel
		if (!this->_shadeSmooth(polyAttr, srcColorf, invu, invv, w, color))
			return;
		
		const u32 total = SmoothSum(topCoverage, coverage);
		color = SmoothMix(color, coverage, dstColor[adr], topCoverage);
		render._isOutlineKept[adr] |= isSampled;
		
		if (coverage >= topCoverage)
		{
			this->_writeSmooth<ISFRONTFACING>(polyAttr, adr, dstColor[adr], color, depth, total, isTranslucent);
		}
		else
		{
			dstColor[adr] = color;
			render._coverage[adr] = total;
		}
		
		return;
	}
	else if ((behind >= 0) && !isSameSurface)
	{
		//behind the edge that crosses the pixel: this shows underneath
		const u32 underCoverage = render._coverage[under];
		const s32 behindUnder = (s32)depth - (s32)attr.depth[under];
		const bool isSameUnder = (underCoverage != FULL_COVERAGE) && (abs(behindUnder) <= this->_surfaceTolerance);
		
		if ((behindUnder >= 0) && !isSameUnder)
			return;
		
		if (!this->_shadeSmooth(polyAttr, srcColorf, invu, invv, w, color))
			return;
		
		if (isSameUnder)
		{
			const u32 total = SmoothSum(underCoverage, coverage);
			color = SmoothMix(color, coverage, render._colorUnder[adr], underCoverage);
			
			if (coverage >= underCoverage)
			{
				this->_writeSmooth<ISFRONTFACING>(polyAttr, under, render._colorUnder[adr], color, depth, total, isTranslucent);
			}
			else
			{
				render._colorUnder[adr] = color;
				render._coverage[under] = total;
			}
		}
		else
		{
			this->_writeSmooth<ISFRONTFACING>(polyAttr, under, render._colorUnder[adr], color, depth, coverage, isTranslucent);
		}
		
		return;
	}
	else
	{
		if (!this->_shadeSmooth(polyAttr, srcColorf, invu, invv, w, color))
			return;
	}
	
	//in front of what was there
	if (coverage != FULL_COVERAGE)
	{
		this->_pushUnder(adr, dstColor[adr]);
		render._isOutlineKept[adr] = isSampled;
	}
	
	this->_writeSmooth<ISFRONTFACING>(polyAttr, adr, dstColor[adr], color, depth, coverage, isTranslucent);
}

//The inside of a polygon: nothing but whole pixels.
template<bool RENDERER> template<bool ISFRONTFACING, bool ISTRANSLUCENT>
void RasterizerUnit<RENDERER>::_spanSmooth(const POLYGON_ATTR polyAttr, size_t adr, FragmentColor *dstColor, const size_t length, __m128 coord, __m128 color, const __m128 coordStep, const __m128 colorStep)
{
	const u8 *coverage = this->_softRender->_coverage;
	CACHE_ALIGN float coord_s[4];
	const size_t end = adr + length;
	
	if (!ISTRANSLUCENT)
		adr += this->_spanOpaque<ISFRONTFACING, true>(polyAttr, adr, dstColor, length, coord, color, coordStep, colorStep);
	
	for (; adr < end; adr++)
	{
		_mm_store_ps(coord_s, coord);
		
		if (ISTRANSLUCENT)
			this->_fragment<ISFRONTFACING, false>(polyAttr, true, adr, dstColor, color, coord_s[0], coord_s[1], coord_s[2], 1.0f / coord_s[3]);
		else if (coverage[adr] == FULL_COVERAGE)
			this->_pixel_SSE2<ISFRONTFACING, false>(polyAttr, false, adr, dstColor[adr], color, coord_s[0], coord_s[1], coord_s[2], 1.0f / coord_s[3], true);
		else
			this->_pixelSmooth<ISFRONTFACING>(polyAttr, false, true, adr, dstColor, FULL_COVERAGE, color, coord_s[0], coord_s[1], coord_s[2], 1.0f / coord_s[3]);
		
		coord = _mm_add_ps(coord, coordStep);
		color = _mm_add_ps(color, colorStep);
	}
}

//Draws a polygon with smooth edges. The pixels inside get exactly the colors they have without smoothing.
//"strength" raises the coverage, and "exact" gives positions that are not rounded: see _TransformVertices.
template<bool RENDERER> template<bool SLI, bool ISFRONTFACING>
void RasterizerUnit<RENDERER>::_shape_smooth(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const s32 framebufferWidth, const s32 framebufferHeight, const CPoly &clippedPoly, const float strength, const float *exact)
{
	const int type = clippedPoly.type;
	
	if (!this->_sort_verts<ISFRONTFACING>(type))
		return;
	
	const bool isNative = this->_softRender->_isNativePosition;
	const float offset = (isNative) ? 0.0f : 15.0f; // see _TransformVertices
	const float alpha = (float)polyAttr.Alpha / 31.0f;
	
	float vx[MAX_CLIPPED_VERTS], vy[MAX_CLIPPED_VERTS];
	int top = 0, bottom = 0;
	for (int i = 0; i < type; i++)
	{
		if (exact == NULL)
		{
			vx[i] = (this->_verts[i]->x + offset) * (1.0f / 16.0f);
			vy[i] = (this->_verts[i]->y + offset) * (1.0f / 16.0f);
		}
		else
		{
			const size_t j = this->_verts[i] - &clippedPoly.clipVerts[0];
			vx[i] = exact[(j * 2) + 0];
			vy[i] = exact[(j * 2) + 1];
		}
		
		if (vy[i] < vy[top])
			top = i;
		if (vy[i] > vy[bottom])
			bottom = i;
	}
	
	if (top == bottom)
		return; // flat: nothing is covered
	
	SmoothPlane plane;
	bool isPlaneKnown = false;
	
	SmoothSide sideA, sideB;
	sideA.start(vx, vy, type, top, bottom, -1);
	sideB.start(vx, vy, type, top, bottom, 1);
	
	const float fullCoverage = (float)FULL_COVERAGE * strength;
	
	float nearest = 1.0e30f, farthest = 0.0f;
	for (int i = 0; i < type; i++)
	{
		const float depth = (gfx3d.renderState.wbuffer) ? this->_verts[i]->w * 4096.0f : this->_verts[i]->z * 16777216.0f;
		nearest = min(nearest, depth);
		farthest = max(farthest, depth);
	}
	
	//until a row gives a better one
	//(never further than what a steep face spans in one pixel, or edge-on faces would mix with what is close to them)
	this->_surfaceSlopeLimit = min(farthest - nearest, (gfx3d.renderState.wbuffer) ? min(nearest / 64.0f, 1048576.0f) : 16384.0f);
	this->_surfaceTolerance = SURFACE_TOLERANCE + (s32)this->_surfaceSlopeLimit;
	this->_equalTolerance = ((gfx3d.renderState.wbuffer) ? DEPTH_EQUALS_TEST_TOLERANCE : DEPTH_EQUALS_TEST_TOLERANCE_Z) + (s32)this->_surfaceSlopeLimit;
	this->_isToleranceKnown = true;
	
	const s32 firstRow = max(0, (s32)floorf(vy[top]));
	const s32 lastRow = min(framebufferHeight, (s32)ceilf(vy[bottom])) - 1;
	
	//the edges that give the colors, followed as in _shape_engine
	edge_fx_fl left, right;
	int lv = type, rv = 0;
	bool hasEdges = true, stepLeft = true, stepRight = true, failure = false;
	
	for (s32 row = firstRow; row <= lastRow; row++)
	{
		while (hasEdges)
		{
			if (stepLeft)  left  = edge_fx_fl((lv == type) ? 0 : lv, lv-1, (VERT**)&this->_verts, failure, isNative);
			if (stepRight) right = edge_fx_fl(rv, rv+1, (VERT**)&this->_verts, failure, isNative);
			stepLeft = stepRight = false;
			
			if (failure)
			{
				hasEdges = false;
				break;
			}
			
			if ((left.Height > 0) && (right.Height > 0))
				break;
			
			if (right.Height <= 0)
			{
				stepRight = true;
				rv++;
			}
			if (left.Height <= 0)
			{
				stepLeft = true;
				lv--;
			}
			
			if (lv <= rv+1)
				hasEdges = false;
		}
		
		const bool hasSample = hasEdges && (left.Y == row) && (right.Y == row);
		sideA.setRow((float)row);
		sideB.setRow((float)row);
		
		if ( (sideA.partCount > 0) && (sideB.partCount > 0) && (!SLI || ((row >= (s32)this->_SLI_startLine) && (row < (s32)this->_SLI_endLine))) )
		{
			const bool isSwapped = (sideA.low + sideA.high) > (sideB.low + sideB.high);
			const SmoothSide &sideL = (isSwapped) ? sideB : sideA;
			const SmoothSide &sideR = (isSwapped) ? sideA : sideB;
			
			const s32 first = max(0, (s32)floorf(min(sideL.low, sideR.low)));
			const s32 last = min(framebufferWidth, (s32)ceilf(max(sideL.high, sideR.high))) - 1;
			const s32 insideFirst = (s32)ceilf(sideL.high);
			const s32 insideLast = (s32)floorf(sideR.low) - 1;
			const u32 insideCoverage = (u32)min((float)FULL_COVERAGE, (min(sideL.height, sideR.height) * fullCoverage) + 0.5f);
			
			//colors: from the edges, exactly as without smoothing
			__m128 coord, coord_dx, color, color_dx;
			s32 start = first, sampledWidth = 0;
			
			if (hasSample && (right.X > left.X))
			{
				start = left.X;
				sampledWidth = right.X - left.X;
				
				float exactWidth = (float)sampledWidth;
				float leftPrestep = 0.0f;
				if (!isNative)
				{
					leftPrestep = 1.0f - ((float)(left.ErrorTerm + 1) / (float)left.Denominator);
					exactWidth += leftPrestep - (1.0f - ((float)(right.ErrorTerm + 1) / (float)right.Denominator));
				}
				
				const __m128 invWidth = _mm_set1_ps(1.0f / exactWidth);
				coord_dx = _mm_mul_ps(_mm_setr_ps(right.u.curr - left.u.curr, right.v.curr - left.v.curr, right.z.curr - left.z.curr, right.invw.curr - left.invw.curr), invWidth);
				color_dx = _mm_mul_ps(_mm_setr_ps(right.color[0].curr - left.color[0].curr, right.color[1].curr - left.color[1].curr, right.color[2].curr - left.color[2].curr, 0.0f), invWidth);
				coord = _mm_add_ps(_mm_setr_ps(left.u.curr, left.v.curr, left.z.curr, left.invw.curr), _mm_mul_ps(coord_dx, _mm_set1_ps(leftPrestep)));
				color = _mm_add_ps(_mm_setr_ps(left.color[0].curr, left.color[1].curr, left.color[2].curr, alpha), _mm_mul_ps(color_dx, _mm_set1_ps(leftPrestep)));
			}
			else
			{
				coord = coord_dx = color = color_dx = _mm_setzero_ps(); // not used
			}
			
			CACHE_ALIGN float coord_s[4];
			
			if (hasSample)
			{
				_mm_store_ps(coord_s, coord_dx);
				this->_toleranceEdges[0] = &left;
				this->_toleranceEdges[1] = &right;
				this->_toleranceSlope[0] = coord_s[2];
				this->_toleranceSlope[1] = coord_s[3];
				this->_isToleranceKnown = false;
			}
			
			size_t adr = ((size_t)row * framebufferWidth) + first;
			
			for (s32 x = first; x <= last; )
			{
				//pixels next to an edge, on either side
				if ((x < insideFirst) || (x > insideLast) || (insideCoverage != FULL_COVERAGE))
				{
					const bool isInside = (x >= insideFirst) && (x <= insideLast);
					const float area = (isInside) ? 1.0f : fabsf(sideR.areaOnLeft((float)x) - sideL.areaOnLeft((float)x));
					u32 coverage = (isInside) ? insideCoverage : (u32)min((float)FULL_COVERAGE, (area * fullCoverage) + 0.5f);
					if (coverage >= (FULL_COVERAGE - 1))
						coverage = FULL_COVERAGE;
					
					//less than that does not show, but the pixels drawn without smoothing are the only ones that a translucent
					//neighbor relies on: keep them
					const bool isSampled = (x >= start) && (x < (start + sampledWidth));
					if (isSampled && (coverage < 2))
						coverage = 2;
					
					if (coverage > 1)
					{
						__m128 coordX, colorX;
						
						if (isSampled || ((sampledWidth > 0) && ((x == (start - 1)) || (x == (start + sampledWidth)))))
						{
							//(next to a pixel drawn without smoothing: same color as that one)
							const __m128 steps = _mm_set1_ps((float)min(sampledWidth - 1, max(0, x - start)));
							coordX = _mm_add_ps(coord, _mm_mul_ps(coord_dx, steps));
							colorX = _mm_add_ps(color, _mm_mul_ps(color_dx, steps));
						}
						else
						{
							//Read the colors, and above all the depth, in the middle of the part that is covered. A pixel away, the
							//depth of a face seen edge-on can already be in front of things that hide it.
							if (!isPlaneKnown)
							{
								plane.set(this->_verts, vx, vy, type, alpha);
								isPlaneKnown = true;
							}
							
							const float middle = (float)x + 0.5f;
							float sx, sy;
							
							if (isInside)
							{
								sx = middle;
								sy = sideL.part[0].top + (sideL.height * 0.5f);
							}
							else if (sampledWidth > 0)
							{
								const bool isRight = (x >= start);
								const SmoothSide::Part &p = ((isRight) ? sideR : sideL).pointNear(middle, sx, sy);
								const float dx = p.x1 - p.x0;
								
								if (fabsf(dx) > p.height)
									sy = min((float)row + 1.0f, max((float)row, (((dx > 0.0f) == isRight) ? sy + (area * 0.5f) : sy - (area * 0.5f))));
								else
									sx += (isRight) ? -(area * 0.5f) : (area * 0.5f);
							}
							else
							{
								float sx2, sy2;
								sideL.pointNear(middle, sx, sy);
								sideR.pointNear(middle, sx2, sy2);
								sx = (sx + sx2) * 0.5f;
								sy = (sy + sy2) * 0.5f;
							}
							
							plane.at(sx, sy, coordX, colorX);
						}
						
						_mm_store_ps(coord_s, coordX);
						this->_pixelSmooth<ISFRONTFACING>(polyAttr, isTranslucent, isSampled, adr, dstColor, coverage, colorX, coord_s[0], coord_s[1], coord_s[2], 1.0f / coord_s[3]);
					}
					
					x++;
					adr++;
					continue;
				}
				
				//inside: nothing but whole pixels
				const s32 end = min(last, insideLast);
				const __m128 steps = _mm_set1_ps((float)(x - start));
				__m128 coordX = _mm_add_ps(coord, _mm_mul_ps(coord_dx, steps));
				__m128 colorX = _mm_add_ps(color, _mm_mul_ps(color_dx, steps));
				__m128 coordStep = coord_dx, colorStep = color_dx;
				
				if ((x < start) || (end >= (start + sampledWidth)))
				{
					//rare: the edges that give the colors are missing, or do not agree
					if (!isPlaneKnown)
					{
						plane.set(this->_verts, vx, vy, type, alpha);
						isPlaneKnown = true;
					}
					
					plane.at((float)x + 0.5f, (float)row + 0.5f, coordX, colorX);
					coordStep = plane.coordX;
					colorStep = plane.colorX;
				}
				
				const size_t length = end - x + 1;
				
				if (isTranslucent)
					this->_spanSmooth<ISFRONTFACING, true>(polyAttr, adr, dstColor, length, coordX, colorX, coordStep, colorStep);
				else
					this->_spanSmooth<ISFRONTFACING, false>(polyAttr, adr, dstColor, length, coordX, colorX, coordStep, colorStep);
				
				x += length;
				adr += length;
			}
		}
		
		if (hasSample)
		{
			left.Step();
			right.Step();
		}
	}
}

//DUO POCKET: draws the line between two vertices, one pixel thick. "nearer" brings it towards the viewer.
template<bool RENDERER> template<bool SLI, bool ISFRONTFACING>
void RasterizerUnit<RENDERER>::_drawEdge(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const s32 framebufferWidth, const s32 framebufferHeight, const VERT *a, const VERT *b, const float nearerZ, const float nearerW, const bool isClosed)
{
	const bool isNative = this->_softRender->_isNativePosition;
	const float offset = (isNative) ? 0.0f : 15.0f;
	
	this->_equalTolerance = 2 * ((gfx3d.renderState.wbuffer) ? DEPTH_EQUALS_TEST_TOLERANCE : DEPTH_EQUALS_TEST_TOLERANCE_Z);
	
	const float sample = (isNative) ? 0.0f : 0.5f;
	float x0 = (a->x + offset) / 16.0f, y0 = (a->y + offset) / 16.0f;
	float x1 = (b->x + offset) / 16.0f, y1 = (b->y + offset) / 16.0f;
	const bool isWide = fabsf(x1 - x0) >= fabsf(y1 - y0);
	
	if ((isWide) ? (x0 > x1) : (y0 > y1))
	{
		swap(a, b);
		swap(x0, x1);
		swap(y0, y1);
	}
	
	const float start = (isWide) ? x0 : y0;
	const float length = (isWide) ? (x1 - x0) : (y1 - y0);
	const s32 first = (s32)floorf(start);
	const s32 last = max(first, (isClosed) ? (s32)floorf(start + length) : (s32)ceilf(start + length) - 1);
	const float alpha = (polyAttr.Alpha == 0) ? 1.0f : (float)polyAttr.Alpha / 31.0f;
	const float invwA = 1.0f / a->w, invwB = 1.0f / b->w;
	
	for (s32 i = max(first, 0); i <= min(last, ((isWide) ? framebufferWidth : framebufferHeight) - 1); i++)
	{
		const float t = (length > 0.0f) ? min(1.0f, max(0.0f, ((float)i + sample - start) / length)) : 0.0f;
		const s32 x = (isWide) ? i : (s32)floorf(x0 + (t * (x1 - x0)));
		const s32 y = (isWide) ? (s32)floorf(y0 + (t * (y1 - y0))) : i;
		
		if ( (x < 0) || (x >= framebufferWidth) || (y < 0) || (y >= framebufferHeight) || (SLI && ((y < (s32)this->_SLI_startLine) || (y >= (s32)this->_SLI_endLine))) )
			continue;
		
		const size_t adr = ((size_t)y * framebufferWidth) + x;
		const float w = max(1.0f / 4096.0f, (1.0f / (invwA + (t * (invwB - invwA)))) - nearerW);
		const float z = max(0.0f, a->z + (t * (b->z - a->z)) - nearerZ);
		const float u = a->u + (t * (b->u - a->u));
		const float v = a->v + (t * (b->v - a->v));
		const float red   = a->fcolor[0] + (t * (b->fcolor[0] - a->fcolor[0]));
		const float green = a->fcolor[1] + (t * (b->fcolor[1] - a->fcolor[1]));
		const float blue  = a->fcolor[2] + (t * (b->fcolor[2] - a->fcolor[2]));
		
#ifdef ENABLE_SSE2
		this->_fragment<ISFRONTFACING, false>(polyAttr, isTranslucent, adr, dstColor, _mm_setr_ps(red, green, blue, alpha), u, v, z, w);
#else
		this->_pixel<ISFRONTFACING, false>(polyAttr, isTranslucent, adr, dstColor[adr], red, green, blue, u, v, z, w);
#endif
	}
}

//DUO POCKET: wireframe polygons (alpha 0) only show their edges.
template<bool RENDERER> template<bool SLI, bool ISFRONTFACING>
void RasterizerUnit<RENDERER>::_drawWireframe(const POLYGON_ATTR polyAttr, FragmentColor *dstColor, const s32 framebufferWidth, const s32 framebufferHeight, const int vertCount)
{
	//An edge must show over the surface it outlines: bring it nearer by one pixel of slope.
	float nearerZ = 0.0f, nearerW = 0.0f, best = 0.0f;
	const VERT *v0 = this->_verts[0];
	
	for (int j = 1; j + 1 < vertCount; j++)
	{
		const VERT *v1 = this->_verts[j], *v2 = this->_verts[j+1];
		const float ax = (v1->x - v0->x) / 16.0f, ay = (v1->y - v0->y) / 16.0f, bx = (v2->x - v0->x) / 16.0f, by = (v2->y - v0->y) / 16.0f;
		const float area = (ax * by) - (bx * ay);
		if (fabsf(area) <= max(best, 0.5f))
			continue;
		
		best = fabsf(area);
		const float az = v1->z - v0->z, bz = v2->z - v0->z, aw = v1->w - v0->w, bw = v2->w - v0->w;
		nearerZ = (fabsf((az * by) - (bz * ay)) + fabsf((bz * ax) - (az * bx))) / best;
		nearerW = (fabsf((aw * by) - (bw * ay)) + fabsf((bw * ax) - (aw * bx))) / best;
	}
	
	nearerZ = min(nearerZ, 1.0f / 256.0f) + (1.0f / 4194304.0f);
	nearerW = min(nearerW, v0->w / 64.0f) + (1.0f / 4096.0f);
	
	for (int j = 0; j < vertCount; j++)
	{
		this->_drawEdge<SLI, ISFRONTFACING>(polyAttr, false, dstColor, framebufferWidth, framebufferHeight, this->_verts[j], this->_verts[(j + 1 < vertCount) ? j + 1 : 0], nearerZ, nearerW, true);
	}
}

//DUO POCKET: a polygon at most one pixel thick can miss every pixel. Draw its long edge, on the left side, where the console fills.
template<bool RENDERER> template<bool SLI, bool ISFRONTFACING>
void RasterizerUnit<RENDERER>::_drawThin(const POLYGON_ATTR polyAttr, const bool isTranslucent, FragmentColor *dstColor, const s32 framebufferWidth, const s32 framebufferHeight, const int vertCount)
{
	const VERT *a = this->_verts[0], *b = this->_verts[1];
	float longest = -1.0f, side = 0.0f;
	
	for (int j = 0; j < vertCount; j++)
	{
		const VERT *v0 = this->_verts[j], *v1 = this->_verts[(j + 1 < vertCount) ? j + 1 : 0];
		const float dx = v1->x - v0->x, dy = v1->y - v0->y, length = (dx * dx) + (dy * dy);
		
		if (length > longest)
		{
			longest = length;
			a = v0;
			b = v1;
		}
	}
	
	//normal of the long edge, pointing right (or down, when the edge is horizontal)
	const float ex = b->x - a->x, ey = b->y - a->y;
	const float nx = fabsf(ey), ny = (ey == 0.0f) ? 1.0f : ((ey > 0.0f) ? -ex : ex);
	side = ((a->x + b->x) * nx) + ((a->y + b->y) * ny);
	
	for (int j = 0; j < vertCount; j++)
	{
		const VERT *v0 = this->_verts[j], *v1 = this->_verts[(j + 1 < vertCount) ? j + 1 : 0];
		const float dx = v1->x - v0->x, dy = v1->y - v0->y;
		const float position = ((v0->x + v1->x) * nx) + ((v0->y + v1->y) * ny);
		
		if ( (((dx * dx) + (dy * dy)) >= (longest * 0.5f)) && (position < side) )
		{
			side = position;
			a = v0;
			b = v1;
		}
	}
	
	this->_drawEdge<SLI, ISFRONTFACING>(polyAttr, isTranslucent, dstColor, framebufferWidth, framebufferHeight, a, b, 0.0f, 0.0f, false);
}

template<bool RENDERER>
void RasterizerUnit<RENDERER>::SetSLI(u32 startLine, u32 endLine, bool debug)
{
	this->_debug_thisPoly = debug;
	this->_SLI_startLine = startLine;
	this->_SLI_endLine = endLine;
}

template<bool RENDERER>
void RasterizerUnit<RENDERER>::SetRenderer(SoftRasterizerRenderer *theRenderer)
{
	this->_softRender = theRenderer;
}

template<bool RENDERER> template <bool SLI, bool USELINEHACK>
FORCEINLINE void RasterizerUnit<RENDERER>::Render()
{
	const size_t polyCount = this->_softRender->GetClippedPolyCount();
	if (polyCount == 0)
	{
		return;
	}
	
	FragmentColor *dstColor = this->_softRender->GetFramebuffer();
	const size_t dstWidth = this->_softRender->GetFramebufferWidth();
	const size_t dstHeight = this->_softRender->GetFramebufferHeight();
	
	const CPoly &firstClippedPoly = this->_softRender->GetClippedPolyByIndex(0);
	const POLY &firstPoly = *firstClippedPoly.poly;
	POLYGON_ATTR polyAttr = firstPoly.attribute;
	TEXIMAGE_PARAM lastTexParams = firstPoly.texParam;
	u32 lastTexPalette = firstPoly.texPalette;
	
	this->_smooth = RENDERER && this->_softRender->_enableSmoothEdges;
	this->_SetupTexture(firstPoly, 0);

	//iterate over polys
	for (size_t i = 0; i < polyCount; i++)
	{
		if (!RENDERER) _debug_thisPoly = (i == this->_softRender->_debug_drawClippedUserPoly);
		if (!this->_softRender->isPolyVisible[i]) continue;
		this->_polynum = i;

		const CPoly &clippedPoly = this->_softRender->GetClippedPolyByIndex(i);
		const POLY &thePoly = *clippedPoly.poly;
		const int vertCount = clippedPoly.type;
		const bool useLineHack = USELINEHACK && (thePoly.vtxFormat & 4) && (!RENDERER || !this->_softRender->isPolyThin[i] || (thePoly.attribute.Mode == POLYGON_MODE_SHADOW));
		
		polyAttr = thePoly.attribute;
		const bool isTranslucent = thePoly.isTranslucent();
		
		if (lastTexParams.value != thePoly.texParam.value || lastTexPalette != thePoly.texPalette)
		{
			lastTexParams = thePoly.texParam;
			lastTexPalette = thePoly.texPalette;
			this->_SetupTexture(thePoly, i);
		}
		
		for (size_t j = 0; j < vertCount; j++)
			this->_verts[j] = &clippedPoly.clipVerts[j];
		for (size_t j = vertCount; j < MAX_CLIPPED_VERTS; j++)
			this->_verts[j] = NULL;
		
		if (RENDERER && (polyAttr.Mode != POLYGON_MODE_SHADOW))
		{
			if (polyAttr.Alpha == 0)
			{
				if (this->_softRender->isPolyBackFacing[i])
					this->_drawWireframe<SLI, false>(polyAttr, dstColor, (s32)dstWidth, (s32)dstHeight, vertCount);
				else
					this->_drawWireframe<SLI, true>(polyAttr, dstColor, (s32)dstWidth, (s32)dstHeight, vertCount);
				
				continue;
			}
			
			const bool isSmooth = this->_smooth && !this->_softRender->isPolyLine[i];
			
			if (this->_softRender->isPolyThin[i] && (!isSmooth || isTranslucent))
			{
				if (this->_softRender->isPolyBackFacing[i])
					this->_drawThin<SLI, false>(polyAttr, isTranslucent, dstColor, (s32)dstWidth, (s32)dstHeight, vertCount);
				else
					this->_drawThin<SLI, true>(polyAttr, isTranslucent, dstColor, (s32)dstWidth, (s32)dstHeight, vertCount);
			}
			
			if (isSmooth)
			{
				const s32 exact = (isTranslucent) ? -1 : this->_softRender->polyExact[i];
				const float strength = (isTranslucent) ? 1.0f : this->_softRender->polyStrength[i];
				
				if (this->_softRender->isPolyBackFacing[i])
					this->_shape_smooth<SLI, false>(polyAttr, isTranslucent, dstColor, (s32)dstWidth, (s32)dstHeight, clippedPoly, (exact < 0) ? strength : 1.0f, NULL);
				else
					this->_shape_smooth<SLI, true>(polyAttr, isTranslucent, dstColor, (s32)dstWidth, (s32)dstHeight, clippedPoly, (exact < 0) ? strength : 1.0f, NULL);
				
				if (exact >= 0)
				{
					//tiny, and rounded to whole pixels: it may have nothing left, or gaps. Draw it where it really is as well.
					for (size_t j = 0; j < vertCount; j++)
						this->_verts[j] = &clippedPoly.clipVerts[j];
					
					if (this->_softRender->isPolyBackFacing[i])
						this->_shape_smooth<SLI, false>(polyAttr, false, dstColor, (s32)dstWidth, (s32)dstHeight, clippedPoly, strength, &this->_softRender->_exactPositions[exact]);
					else
						this->_shape_smooth<SLI, true>(polyAttr, false, dstColor, (s32)dstWidth, (s32)dstHeight, clippedPoly, strength, &this->_softRender->_exactPositions[exact]);
				}
				
				continue;
			}
		}
		
		if (!this->_softRender->isPolyBackFacing[i])
		{
			if (polyAttr.Mode == POLYGON_MODE_SHADOW)
			{
				if (useLineHack)
				{
					this->_shape_engine<SLI, true, true, true>(polyAttr, isTranslucent, dstColor, dstWidth, dstHeight, vertCount);
				}
				else
				{
					this->_shape_engine<SLI, true, true, false>(polyAttr, isTranslucent, dstColor, dstWidth, dstHeight, vertCount);
				}
			}
			else
			{
				if (useLineHack)
				{
					this->_shape_engine<SLI, true, false, true>(polyAttr, isTranslucent, dstColor, dstWidth, dstHeight, vertCount);
				}
				else
				{
					this->_shape_engine<SLI, true, false, false>(polyAttr, isTranslucent, dstColor, dstWidth, dstHeight, vertCount);
				}
			}
		}
		else
		{
			if (polyAttr.Mode == POLYGON_MODE_SHADOW)
			{
				if (useLineHack)
				{
					this->_shape_engine<SLI, false, true, true>(polyAttr, isTranslucent, dstColor, dstWidth, dstHeight, vertCount);
				}
				else
				{
					this->_shape_engine<SLI, false, true, false>(polyAttr, isTranslucent, dstColor, dstWidth, dstHeight, vertCount);
				}
			}
			else
			{
				if (useLineHack)
				{
					this->_shape_engine<SLI, false, false, true>(polyAttr, isTranslucent, dstColor, dstWidth, dstHeight, vertCount);
				}
				else
				{
					this->_shape_engine<SLI, false, false, false>(polyAttr, isTranslucent, dstColor, dstWidth, dstHeight, vertCount);
				}
			}
		}
	}
}

template <bool USELINEHACK>
void* _HACK_Viewer_ExecUnit(void *arg)
{
	RasterizerUnit<false> *unit = (RasterizerUnit<false> *)arg;
	unit->Render<false, USELINEHACK>();
	
	return 0;
}

template <bool USELINEHACK>
void* SoftRasterizer_RunRasterizerUnit(void *arg)
{
	RasterizerUnit<true> *unit = (RasterizerUnit<true> *)arg;
	unit->Render<true, USELINEHACK>();
	
	return 0;
}

static void* SoftRasterizer_RunProcessAllVertices(void *arg)
{
	SoftRasterizerRenderer *softRender = (SoftRasterizerRenderer *)arg;
	softRender->ProcessAllVertices();
	
	return NULL;
}

static void* SoftRasterizer_RunGetAndLoadAllTextures(void *arg)
{
	SoftRasterizerRenderer *softRender = (SoftRasterizerRenderer *)arg;
	softRender->GetAndLoadAllTextures();
	
	return NULL;
}

static void* SoftRasterizer_RunClearFramebuffer(void *arg)
{
	SoftRasterizerRenderer *softRender = (SoftRasterizerRenderer *)arg;
	softRender->ClearFramebuffer(*softRender->currentRenderState);
	
	return NULL;
}

static void* SoftRasterizer_RunRenderEdgeMarkAndFog(void *arg)
{
	SoftRasterizerPostProcessParams *params = (SoftRasterizerPostProcessParams *)arg;
	params->renderer->RenderEdgeMarkingAndFog(*params);
	
	return NULL;
}

static void* SoftRasterizer_RunClearUsingValues(void *arg)
{
	SoftRasterizerClearParam *param = (SoftRasterizerClearParam *)arg;
	param->renderer->ClearUsingValues_Execute(param->startPixel, param->endPixel);
	
	return NULL;
}

static Render3D* SoftRasterizerRendererCreate()
{
#if defined(ENABLE_AVX)
	return new SoftRasterizerRenderer_AVX;
#elif defined(ENABLE_SSE2)
	return new SoftRasterizerRenderer_SSE2;
#elif defined(ENABLE_ALTIVEC)
	return new SoftRasterizerRenderer_Altivec;
#else
	return new SoftRasterizerRenderer;
#endif
}

static void SoftRasterizerRendererDestroy()
{
	if (CurrentRenderer != BaseRenderer)
	{
#if defined(ENABLE_AVX)
		SoftRasterizerRenderer_AVX *oldRenderer = (SoftRasterizerRenderer_AVX *)CurrentRenderer;
#elif defined(ENABLE_SSE2)
		SoftRasterizerRenderer_SSE2 *oldRenderer = (SoftRasterizerRenderer_SSE2 *)CurrentRenderer;
#elif defined(ENABLE_ALTIVEC)
		SoftRasterizerRenderer_Altivec *oldRenderer = (SoftRasterizerRenderer_Altivec *)CurrentRenderer;
#else
		SoftRasterizerRenderer *oldRenderer = (SoftRasterizerRenderer *)CurrentRenderer;
#endif
		
		CurrentRenderer = BaseRenderer;
		delete oldRenderer;
	}
}

SoftRasterizerTexture::SoftRasterizerTexture(TEXIMAGE_PARAM texAttributes, u32 palAttributes) : Render3DTexture(texAttributes, palAttributes)
{
	_cacheSize = GetUnpackSizeUsingFormat(TexFormat_15bpp);
	_unpackData = (u32 *)malloc_alignedCacheLine(_cacheSize);
	
	_customBuffer = NULL;
	
	_renderData = _unpackData;
	_renderWidth = _sizeS;
	_renderHeight = _sizeT;
	_renderWidthMask = _renderWidth - 1;
	_renderHeightMask = _renderHeight - 1;
	_renderWidthShift = 0;
	
	_deposterizeSrcSurface.Surface = (unsigned char *)_unpackData;
	
	u32 tempWidth = _renderWidth;
	while ( (tempWidth & 1) == 0)
	{
		tempWidth >>= 1;
		_renderWidthShift++;
	}
}

SoftRasterizerTexture::~SoftRasterizerTexture()
{
	free_aligned(this->_unpackData);
	free_aligned(this->_deposterizeDstSurface.Surface);
	free_aligned(this->_customBuffer);
}

FORCEINLINE void SoftRasterizerTexture::_clamp(s32 &val, const int size, const s32 sizemask) const
{
	if(val<0) val = 0;
	if(val>sizemask) val = sizemask;
}

FORCEINLINE void SoftRasterizerTexture::_hclamp(s32 &val) const
{
	_clamp(val, this->_renderWidth, this->_renderWidthMask);
}

FORCEINLINE void SoftRasterizerTexture::_vclamp(s32 &val) const
{
	_clamp(val, this->_renderHeight, this->_renderHeightMask);
}

FORCEINLINE void SoftRasterizerTexture::_repeat(s32 &val, const int size, const s32 sizemask) const
{
	val &= sizemask;
}

FORCEINLINE void SoftRasterizerTexture::_hrepeat(s32 &val) const
{
	_repeat(val, this->_renderWidth, this->_renderWidthMask);
}

FORCEINLINE void SoftRasterizerTexture::_vrepeat(s32 &val) const
{
	_repeat(val, this->_renderHeight, this->_renderHeightMask);
}

FORCEINLINE void SoftRasterizerTexture::_flip(s32 &val, const int size, const s32 sizemask) const
{
	val &= ((size<<1)-1);
	if(val>=size) val = (size<<1)-val-1;
}

FORCEINLINE void SoftRasterizerTexture::_hflip(s32 &val) const
{
	_flip(val, this->_renderWidth, this->_renderWidthMask);
}

FORCEINLINE void SoftRasterizerTexture::_vflip(s32 &val) const
{
	_flip(val, this->_renderHeight, this->_renderHeightMask);
}

void SoftRasterizerTexture::Load()
{
	if (this->_scalingFactor == 1 && !this->_useDeposterize)
	{
		this->Unpack<TexFormat_15bpp>((u32 *)this->_renderData);
		
		//DUO POCKET: the console turns the 5-bit colors of the textures into c*2+1 (0 stays 0). The conversion above
		//leaves the last bit out for the dark ones.
		const size_t texelCount = (size_t)this->_renderWidth * (size_t)this->_renderHeight;
		size_t i = 0;
#ifdef ENABLE_SSE2
		for (; i + 4 <= texelCount; i += 4)
		{
			const __m128i texels = _mm_loadu_si128((__m128i *)(this->_renderData + i));
			const __m128i lastBit = _mm_andnot_si128(_mm_cmpeq_epi8(texels, _mm_setzero_si128()), _mm_set1_epi32(0x00010101));
			_mm_storeu_si128((__m128i *)(this->_renderData + i), _mm_or_si128(texels, lastBit));
		}
#endif
		for (; i < texelCount; i++)
		{
			FragmentColor &texel = ((FragmentColor *)this->_renderData)[i];
			if (texel.r != 0) texel.r |= 1;
			if (texel.g != 0) texel.g |= 1;
			if (texel.b != 0) texel.b |= 1;
		}
	}
	else
	{
		u32 *textureSrc = this->_unpackData;
		
		this->Unpack<TexFormat_32bpp>(textureSrc);
		
		if (this->_useDeposterize)
		{
			RenderDeposterize(this->_deposterizeSrcSurface, this->_deposterizeDstSurface);
			textureSrc = (u32 *)this->_deposterizeDstSurface.Surface;
		}
		
		switch (this->_scalingFactor)
		{
			case 2:
				this->_Upscale<2>(textureSrc, this->_customBuffer);
				break;
				
			case 4:
				this->_Upscale<4>(textureSrc, this->_customBuffer);
				break;
				
			default:
				break;
		}
		
		ColorspaceConvertBuffer8888To6665<false, false>(this->_renderData, this->_renderData, this->_renderWidth * this->_renderHeight);
	}
	
	this->_isLoadNeeded = false;
}

u32* SoftRasterizerTexture::GetUnpackData()
{
	return this->_unpackData;
}

u32* SoftRasterizerTexture::GetRenderData()
{
	return this->_renderData;
}

s32 SoftRasterizerTexture::GetRenderWidth() const
{
	return this->_renderWidth;
}

s32 SoftRasterizerTexture::GetRenderHeight() const
{
	return this->_renderHeight;
}

s32 SoftRasterizerTexture::GetRenderWidthMask() const
{
	return this->_renderWidthMask;
}

s32 SoftRasterizerTexture::GetRenderHeightMask() const
{
	return this->_renderHeightMask;
}

u32 SoftRasterizerTexture::GetRenderWidthShift() const
{
	return this->_renderWidthShift;
}

FORCEINLINE void SoftRasterizerTexture::GetRenderSamplerCoordinates(const u8 wrapMode, s32 &iu, s32 &iv) const
{
	switch (wrapMode)
	{
		//flip none
		case 0x0: _hclamp(iu);  _vclamp(iv);  break;
		case 0x1: _hrepeat(iu); _vclamp(iv);  break;
		case 0x2: _hclamp(iu);  _vrepeat(iv); break;
		case 0x3: _hrepeat(iu); _vrepeat(iv); break;
		//flip S
		case 0x4: _hclamp(iu);  _vclamp(iv);  break;
		case 0x5: _hflip(iu);   _vclamp(iv);  break;
		case 0x6: _hclamp(iu);  _vrepeat(iv); break;
		case 0x7: _hflip(iu);   _vrepeat(iv); break;
		//flip T
		case 0x8: _hclamp(iu);  _vclamp(iv);  break;
		case 0x9: _hrepeat(iu); _vclamp(iv);  break;
		case 0xA: _hclamp(iu);  _vflip(iv);   break;
		case 0xB: _hrepeat(iu); _vflip(iv);   break;
		//flip both
		case 0xC: _hclamp(iu);  _vclamp(iv);  break;
		case 0xD: _hflip(iu);   _vclamp(iv);  break;
		case 0xE: _hclamp(iu);  _vflip(iv);   break;
		case 0xF: _hflip(iu);   _vflip(iv);   break;
	}
}

void SoftRasterizerTexture::SetUseDeposterize(bool willDeposterize)
{
	this->_useDeposterize = willDeposterize;
	
	if ( (this->_deposterizeDstSurface.Surface == NULL) && willDeposterize )
	{
		this->_deposterizeDstSurface.Surface = (unsigned char *)malloc_alignedCacheLine(this->_cacheSize * 2);
		this->_deposterizeDstSurface.workingSurface[0] = this->_deposterizeDstSurface.Surface + this->_cacheSize;
	}
	else if ( (this->_deposterizeDstSurface.Surface != NULL) && !willDeposterize )
	{
		free_aligned(this->_deposterizeDstSurface.Surface);
		this->_deposterizeDstSurface.Surface = NULL;
	}
	
	if (this->_scalingFactor == 1)
	{
		if (this->_useDeposterize)
		{
			this->_renderData = (u32 *)this->_deposterizeDstSurface.Surface;
		}
		else
		{
			this->_renderData = this->_unpackData;
		}
	}
	else
	{
		this->_renderData = this->_customBuffer;
	}
}

void SoftRasterizerTexture::SetScalingFactor(size_t scalingFactor)
{
	if (  (scalingFactor != 2) && (scalingFactor != 4) )
	{
		scalingFactor = 1;
	}
	
	u32 newWidth = this->_sizeS * scalingFactor;
	u32 newHeight = this->_sizeT * scalingFactor;
	
	if (this->_renderWidth != newWidth || this->_renderHeight != newHeight)
	{
		u32 *oldBuffer = this->_customBuffer;
		this->_customBuffer = (u32 *)malloc_alignedCacheLine(newWidth * newHeight * sizeof(u32));
		free_aligned(oldBuffer);
	}
	
	this->_scalingFactor = scalingFactor;
	this->_renderWidth = newWidth;
	this->_renderHeight = newHeight;
	this->_renderWidthMask = newWidth - 1;
	this->_renderHeightMask = newHeight - 1;
	this->_renderWidthShift = 0;
	
	u32 tempWidth = newWidth;
	while ( (tempWidth & 1) == 0)
	{
		tempWidth >>= 1;
		this->_renderWidthShift++;
	}
	
	if (this->_scalingFactor == 1)
	{
		if (this->_useDeposterize)
		{
			this->_renderData = (u32 *)this->_deposterizeDstSurface.Surface;
		}
		else
		{
			this->_renderData = this->_unpackData;
		}
	}
	else
	{
		this->_renderData = this->_customBuffer;
	}
}

GPU3DInterface gpu3DRasterize = {
	"SoftRasterizer",
	SoftRasterizerRendererCreate,
	SoftRasterizerRendererDestroy
};

SoftRasterizerRenderer::SoftRasterizerRenderer()
{
	_deviceInfo.renderID = RENDERID_SOFTRASTERIZER;
	_deviceInfo.renderName = "SoftRasterizer";
	_deviceInfo.isTexturingSupported = true;
	_deviceInfo.isEdgeMarkSupported = true;
	_deviceInfo.isFogSupported = true;
	_deviceInfo.isTextureSmoothingSupported = false;
	_deviceInfo.maxAnisotropy = 1.0f;
	_deviceInfo.maxSamples = 0;
	
	_clippedPolyList = (CPoly *)malloc_alignedCacheLine(POLYLIST_SIZE * 2 * sizeof(CPoly));
	
	_task = NULL;
	
	_debug_drawClippedUserPoly = -1;
	
	_renderGeometryNeedsFinish = false;
	_framebufferAttributes = NULL;
	_enableSmoothEdges = false;
	_coverage = NULL;
	_colorUnder = NULL;
	_isOutlineKept = NULL;
	_underOffset = 0;
	
	_enableHighPrecisionColorInterpolation = CommonSettings.GFX3D_HighResolutionInterpolateColor;
	_enableLineHack = CommonSettings.GFX3D_LineHack;
	_enableFragmentSamplingHack = CommonSettings.GFX3D_TXTHack;
	
	_HACK_viewer_rasterizerUnit.SetSLI(0, _framebufferHeight, false);
	
	const size_t coreCount = CommonSettings.num_cores;
	//_threadCount = coreCount;
	
	if (_threadCount > SOFTRASTERIZER_MAX_THREADS)
	{
		//	_threadCount = SOFTRASTERIZER_MAX_THREADS;
	}
	
	if (true) //(_threadCount < 2)
	{
		//_threadCount = 0;
		
		_nativeLinesPerThread = GPU_FRAMEBUFFER_NATIVE_HEIGHT;
		_nativePixelsPerThread = GPU_FRAMEBUFFER_NATIVE_WIDTH * GPU_FRAMEBUFFER_NATIVE_HEIGHT;
		_customLinesPerThread = _framebufferHeight;
		_customPixelsPerThread = _framebufferPixCount;
		
		_threadPostprocessParam[0].renderer = this;
		_threadPostprocessParam[0].startLine = 0;
		_threadPostprocessParam[0].endLine = _framebufferHeight;
		_threadPostprocessParam[0].enableEdgeMarking = true;
		_threadPostprocessParam[0].enableFog = true;
		_threadPostprocessParam[0].fogColor = 0x80FFFFFF;
		_threadPostprocessParam[0].fogAlphaOnly = false;
		
		_threadClearParam[0].renderer = this;
		_threadClearParam[0].startPixel = 0;
		_threadClearParam[0].endPixel = _framebufferPixCount;
		
		_rasterizerUnit[0].SetSLI(_threadPostprocessParam[0].startLine, _threadPostprocessParam[0].endLine, false);
		_rasterizerUnit[0].SetRenderer(this);
	}
	else
	{
		_task = new Task[_threadCount];
		
		_nativeLinesPerThread = GPU_FRAMEBUFFER_NATIVE_HEIGHT / _threadCount;
		_nativePixelsPerThread = (GPU_FRAMEBUFFER_NATIVE_WIDTH * GPU_FRAMEBUFFER_NATIVE_HEIGHT)  / _threadCount;
		_customLinesPerThread = _framebufferHeight / _threadCount;
		_customPixelsPerThread = _framebufferPixCount / _threadCount;
		
		for (size_t i = 0; i < _threadCount; i++)
		{
			_threadPostprocessParam[i].renderer = this;
			_threadPostprocessParam[i].startLine = i * _customLinesPerThread;
			_threadPostprocessParam[i].endLine = (i < _threadCount - 1) ? (i + 1) * _customLinesPerThread : _framebufferHeight;
			_threadPostprocessParam[i].enableEdgeMarking = true;
			_threadPostprocessParam[i].enableFog = true;
			_threadPostprocessParam[i].fogColor = 0x80FFFFFF;
			_threadPostprocessParam[i].fogAlphaOnly = false;
			
			_threadClearParam[i].renderer = this;
			_threadClearParam[i].startPixel = i * _customPixelsPerThread;
			_threadClearParam[i].endPixel = (i < _threadCount - 1) ? (i + 1) * _customPixelsPerThread : _framebufferPixCount;
			
			_rasterizerUnit[i].SetSLI(_threadPostprocessParam[i].startLine, _threadPostprocessParam[i].endLine, false);
			_rasterizerUnit[i].SetRenderer(this);
			
#ifdef DESMUME_COCOA
			// The Cocoa port takes advantage of hand-optimized thread priorities
			// to help stabilize performance when running SoftRasterizer.
			//_task[i].start(false, 43);
#else
			char name[16];
			snprintf(name, 16, "rasterizer %d", i);
			//_task[i].start(false, 0, name);
#endif
		}
	}
	
	__InitTables();
	Reset();
	
	if (_threadCount == 0)
	{
		printf("SoftRasterizer: Running directly on the emulation thread. (Multithreading disabled.)\n");
	}
	else
	{
		printf("SoftRasterizer: Running using %d additional %s. (Multithreading enabled.)\n",
			   (int)_threadCount, (_threadCount == 1) ? "thread" : "threads");
	}
}

SoftRasterizerRenderer::~SoftRasterizerRenderer()
{
	for (size_t i = 0; i < this->_threadCount; i++)
	{
		this->_task[i].finish();
		this->_task[i].shutdown();
	}
	
	delete[] this->_task;
	this->_task = NULL;
	
	delete this->_framebufferAttributes;
	this->_framebufferAttributes = NULL;
	
	free_aligned(this->_coverage);
	this->_coverage = NULL;
	free_aligned(this->_colorUnder);
	this->_colorUnder = NULL;
	free_aligned(this->_isOutlineKept);
	this->_isOutlineKept = NULL;
	
	free_aligned(this->_clippedPolyList);
	this->_clippedPolyList = NULL;
}

void SoftRasterizerRenderer::__InitTables()
{
	static bool needTableInit = true;
	
	if (needTableInit)
	{
		for (size_t i = 0; i < 64; i++)
		{
			inverse_table[i] = (i == 0) ? 0 : (65536 + i - 1) / i;
			
			for (size_t j = 0; j < 64; j++)
			{
				modulate_table[i][j] = ((i+1) * (j+1) - 1) >> 6;
				for (size_t a = 0; a < 32; a++)
					decal_table[a][i][j] = ((i*a) + (j*(31-a))) >> 5;
			}
		}
		
		needTableInit = false;
	}
}

ClipperMode SoftRasterizerRenderer::GetPreferredPolygonClippingMode() const
{
	return (this->_enableHighPrecisionColorInterpolation) ? ClipperMode_FullColorInterpolate : ClipperMode_Full;
}

void SoftRasterizerRenderer::_TransformVertices()
{
	const float hScalar = (float)this->_framebufferHeight / (float)GPU_FRAMEBUFFER_NATIVE_HEIGHT;
	
	//DUO POCKET: sixteenths of a framebuffer pixel in one console pixel
	const s32 xScale = (s32)((this->_framebufferWidth  * 16) / GPU_FRAMEBUFFER_NATIVE_WIDTH);
	const s32 yScale = (s32)((this->_framebufferHeight * 16) / GPU_FRAMEBUFFER_NATIVE_HEIGHT);
	
	this->_exactPositions.clear();
	
	const u32 dotDepth = T1ReadWord(MMU.ARM9_REG, 0x610) & 0x7FFF; // zero until the game sets it
	const float dotLimit = (dotDepth != 0) ? (float)((dotDepth * 0x200) + 0x1FF) / 4096.0f : 0.0f;
	
	//viewport transforms
	for (size_t i = 0; i < this->_clippedPolyCount; i++)
	{
		CPoly &poly = this->_clippedPolyList[i];
		const size_t vtxCount = (size_t)poly.type;
		
		VIEWPORT viewport;
		viewport.decode(poly.poly->viewport);
		
		// The maximum viewport y-value is 191. Values above 191 need to wrap
		// around and go negative.
		//
		// Test case: The Homie Rollerz character select screen sets the y-value
		// to 253, which then wraps around to -2.
		const s32 viewTop = 192 - (s32)viewport.height - ((viewport.y > 191) ? ((s32)viewport.y - 0xFF) : (s32)viewport.y);
		
		float px[MAX_CLIPPED_VERTS];
		float py[MAX_CLIPPED_VERTS];
		
		//DUO POCKET: polygons facing the screen (sprites, interface layers) have one single depth. Give it the steps of the
		//console, on which layers closer than one step are tied and the first one drawn stays.
		s32 flatDepth = this->_GetFlatDepth(poly);
		
		for (size_t j = 0; j < vtxCount; j++)
		{
			VERT &vert = poly.clipVerts[j];
			
			// TODO: Possible divide by zero with the w-coordinate.
			// Is the vertex being read correctly? Is 0 a valid value for w?
			// If both of these questions answer to yes, then how does the NDS handle a NaN?
			// For now, simply prevent w from being zero.
			//
			// Test case: Dance scenes in Princess Debut can generate undefined vertices
			// when the -ffast-math option (relaxed IEEE754 compliance) is used.
			const float vertw = (vert.coord[3] != 0.0f) ? vert.coord[3] : 0.00000001f;
			const float depthw = ((flatDepth >= 0) && gfx3d.renderState.wbuffer) ? (float)flatDepth / 4096.0f : vertw;
			const float invw = 1.0f / vertw;
			const float invDepthw = 1.0f / depthw;
			
			//screen position in console pixels, from the top left corner
			px[j] = ((vert.coord[0] + vertw) * 0.5f * invw * (float)viewport.width) + (float)viewport.x;
			py[j] = ((vertw - vert.coord[1]) * 0.5f * invw * (float)viewport.height) + (float)viewTop;
			
			//here is a hack which needs to be removed.
			//at some point our shape engine needs these to be converted to "fixed point"
			//which is currently just a float
			//
			//DUO POCKET: whole arithmetic, as on the console. With floats, a vertex sitting right on the border of the screen
			//could end up a hair before it, which left the last line or column of the screen empty.
			const s64 fw = max<s64>(1, (s64)floorf((vertw * 4096.0f) + 0.5f));
			const s64 fx = max<s64>(0, (s64)floorf((vert.coord[0] * 4096.0f) + 0.5f) + fw);
			const s64 fy = max<s64>(0, fw - (s64)floorf((vert.coord[1] * 4096.0f) + 0.5f));
			
			if (this->_isNativePosition)
			{
				//at the native size, use the very same whole pixels as the console.
				vert.coord[0] = (float)(16 * ((s32)((fx * (s64)viewport.width) / (2 * fw)) + (s32)viewport.x));
				vert.coord[1] = (float)(16 * ((s32)((fy * (s64)viewport.height) / (2 * fw)) + viewTop));
			}
			else
			{
				//at higher sizes, keep the fraction. The rasterizer rounds up where the console rounds down: moving
				//everything by 15/16 pixel makes both agree, so that 3D objects line up with the 2D layers.
				vert.coord[0] = (float)((s32)((fx * (s64)viewport.width * xScale) / (2 * fw)) + ((s32)viewport.x * xScale) - 15);
				vert.coord[1] = (float)((s32)((fy * (s64)viewport.height * yScale) / (2 * fw)) + (viewTop * yScale) - 15);
			}
			
			vert.coord[2] = ((flatDepth >= 0) && !gfx3d.renderState.wbuffer) ? (float)flatDepth / 16777216.0f : (vert.coord[2] + vertw) * 0.5f * invw;
			vert.coord[3] = depthw;
			
			//perspective-correct the texture coordinates and the colors
			vert.texcoord[0] *= invDepthw;
			vert.texcoord[1] *= invDepthw;
			//DUO POCKET: the console interpolates its 5-bit colors as c*16+15 (0 stays 0), then drops 3 bits. Counted here
			//with 6 bits, that is 7/8 more than the value of the vertex, and the fraction is dropped for each pixel.
			for (size_t k = 0; k < 3; k++)
				vert.fcolor[k] = (vert.fcolor[k] > 0.0f) ? (vert.fcolor[k] + 0.875f) * invDepthw : 0.0f;
		}
		
		//DUO POCKET: the facing comes from the precise positions, as thin polygons may collapse once rounded.
		// we have to support somewhat non-convex polygons (see NSMB world map 1st screen).
		// this version should handle those cases better.
		float facing = 0.0f;
		for (size_t j = 1; j + 1 < vtxCount; j++)
		{
			facing += ((py[j+1] - py[0]) + (py[j] - py[0])) * (px[j+1] - px[j]);
		}
		facing += (py[1] - py[0]) * (px[1] - px[0]);
		facing += (py[vtxCount-1] - py[0]) * (px[0] - px[vtxCount-1]);
		
		this->isPolyBackFacing[i] = (facing < 0);
		
		//DUO POCKET: the console always draws at least one pixel per line. Polygons at most one pixel thick need it here too.
		float longest = 0.0f;
		for (size_t j = 0; j < vtxCount; j++)
		{
			const size_t k = (j + 1 < vtxCount) ? j + 1 : 0;
			longest = max(longest, ((px[k] - px[j]) * (px[k] - px[j])) + ((py[k] - py[j]) * (py[k] - py[j])));
		}
		this->isPolyThin[i] = (facing * facing * hScalar * hScalar) <= (4.0f * longest);
		
		//Lines and dots have no surface at all: at most two different vertices.
		this->isPolyLine[i] = false;
		if (this->isPolyThin[i])
		{
			size_t other = 0;
			bool isLine = true;
			for (size_t j = 1; (j < vtxCount) && isLine; j++)
			{
				if ((px[j] == px[0]) && (py[j] == py[0]))
					continue;
				if (other == 0)
					other = j;
				else
					isLine = (px[j] == px[other]) && (py[j] == py[other]);
			}
			this->isPolyLine[i] = isLine;
		}
		
		this->polyStrength[i] = 1.0f;
		this->polyExact[i] = -1;
		if (this->_enableSmoothEdges && this->isPolyThin[i] && !this->isPolyLine[i])
		{
			this->_SetTinyPolygon(i, poly, px, py, fabsf(facing) * 0.5f, hScalar);
		}
		
		//Polygons reduced to one single dot are hidden beyond the distance set by the game, unless they ask to be kept.
		this->isPolyHiddenDot[i] = false;
		if (this->isPolyThin[i] && (dotLimit > 0.0f) && !(poly.poly->attribute.value & (1 << 13)))
		{
			bool isHidden = true;
			for (size_t j = 0; (j < vtxCount) && isHidden; j++)
			{
				isHidden = (floorf(px[j]) == floorf(px[0])) && (floorf(py[j]) == floorf(py[0])) && (poly.clipVerts[j].coord[3] > dotLimit);
			}
			this->isPolyHiddenDot[i] = isHidden;
		}
	}
}

//DUO POCKET: a wire or a spark narrower than a pixel covers next to nothing and would vanish. The console still draws one
//pixel, solid for a dot, about half of its color along a wire: raise the coverage to match. Large faces seen edge-on are
//just as narrow on screen, but must fade away instead. Their depth tells them apart: it changes a lot across their width.
void SoftRasterizerRenderer::_SetTinyPolygon(const size_t index, const CPoly &poly, const float *px, const float *py, const float area, const float scale)
{
	const size_t vtxCount = (size_t)poly.type;
	size_t a = 0, b = 1;
	float longest = 0.0f;
	
	for (size_t j = 0; j < vtxCount; j++)
	{
		const size_t k = (j + 1 < vtxCount) ? j + 1 : 0;
		const float length = ((px[k] - px[j]) * (px[k] - px[j])) + ((py[k] - py[j]) * (py[k] - py[j]));
		if (length > longest)
		{
			longest = length;
			a = j;
			b = k;
		}
	}
	
	if ((longest <= 0.0f) || (area <= 0.0f))
		return;
	
	const float length = sqrtf(longest);
	const float ex = (px[b] - px[a]) / length, ey = (py[b] - py[a]) / length;
	const float invwA = 1.0f / poly.clipVerts[a].coord[3], invwB = 1.0f / poly.clipVerts[b].coord[3];
	
	for (size_t j = 0; j < vtxCount; j++)
	{
		if ((j == a) || (j == b))
			continue;
		
		const float dx = px[j] - px[a], dy = py[j] - py[a];
		const float along = min(1.0f, max(0.0f, ((dx * ex) + (dy * ey)) / length));
		const float across = fabsf((dx * ey) - (dy * ex));
		const float w = 1.0f / (invwA + (along * (invwB - invwA)));
		
		if (fabsf(poly.clipVerts[j].coord[3] - w) > (((w * across) / 64.0f) + (4.0f / 4096.0f)))
			return; // seen edge-on
	}
	
	//what the console draws, over what is really covered, both in pixels of the picture
	const float thickness = (area / length) * scale;
	const float dot = min(1.0f, max(0.0f, (3.0f - (length * scale)) * 0.5f));
	const float drawn = max(1.0f, length * scale) * max(dot, 0.5f + (0.5f * min(1.0f, thickness)));
	this->polyStrength[index] = min(64.0f, max(1.0f, drawn / (area * scale * scale)));
	
	if (this->_isNativePosition)
	{
		//rounded to whole pixels, it may have kept enough already
		float rounded = 0.0f;
		for (size_t j = 0; j < vtxCount; j++)
		{
			const float *from = poly.clipVerts[j].coord, *to = poly.clipVerts[(j + 1 < vtxCount) ? j + 1 : 0].coord;
			rounded += (from[0] * to[1]) - (to[0] * from[1]);
		}
		if ((fabsf(rounded) * (0.5f / 256.0f)) >= (drawn * 0.75f))
			return;
		
		this->polyExact[index] = (s32)this->_exactPositions.size();
		for (size_t j = 0; j < vtxCount; j++)
		{
			this->_exactPositions.push_back(px[j]);
			this->_exactPositions.push_back(py[j]);
		}
	}
}

//DUO POCKET: returns the depth of a polygon whose vertices all have the same one, as the console would store it, or -1.
s32 SoftRasterizerRenderer::_GetFlatDepth(const CPoly &poly)
{
	s64 depth = -1;
	
	for (size_t j = 0; j < (size_t)poly.type; j++)
	{
		const VERT &vert = poly.clipVerts[j];
		const s64 fw = (s64)floorf((vert.coord[3] * 4096.0f) + 0.5f);
		s64 d = fw;
		
		if (fw <= 0)
			return -1;
		
		if (gfx3d.renderState.wbuffer)
		{
			//16 significant bits are kept, by groups of 4
			s32 bits = 16;
			while (fw >> bits)
				bits += 4;
			d = (fw >> (bits - 16)) << (bits - 16);
		}
		else
		{
			const s64 fz = (s64)floorf((vert.coord[2] * 4096.0f) + 0.5f);
			d = min<s64>(max<s64>(((fz * 0x4000) / fw) + 0x3FFF, 0), 0x7FFF) * 0x200;
		}
		
		if ((j > 0) && (d != depth))
			return -1;
		
		depth = d;
	}
	
	return (depth > 0xFFFFFF) ? -1 : (s32)depth;
}

void SoftRasterizerRenderer::_GetPolygonStates()
{
	static const bool visibleFunction[2][4] = {
		//always false, backfacing, !backfacing, always true
		{ false, false, true, true },
		{ false, true, false, true }
	};
	
	for (size_t i = 0; i < this->_clippedPolyCount; i++)
	{
		const u8 cullingMode = this->_clippedPolyList[i].poly->attribute.SurfaceCullingMode;
		
		//HACK: backface culling
		//this should be moved to gfx3d, but first we need to redo the way the lists are built
		//because it is too convoluted right now.
		//(must we throw out verts if a poly gets backface culled? if not, then it might be easier)
		this->isPolyVisible[i] = visibleFunction[this->isPolyBackFacing[i]][cullingMode] && !this->isPolyHiddenDot[i];
	}
}

void SoftRasterizerRenderer::GetAndLoadAllTextures()
{
	for (size_t i = 0; i < this->_clippedPolyCount; i++)
	{
		const CPoly &clippedPoly = this->_clippedPolyList[i];
		const POLY &thePoly = *clippedPoly.poly;
		
		//make sure all the textures we'll need are cached
		//(otherwise on a multithreaded system there will be multiple writers--
		//this SHOULD be read-only, although some day the texcache may collect statistics or something
		//and then it won't be safe.
		this->_textureList[i] = this->GetLoadedTextureFromPolygon(thePoly, this->_enableTextureSampling);
	}
}

void SoftRasterizerRenderer::ProcessAllVertices()
{
	this->_TransformVertices();
	this->_GetPolygonStates();
}

Render3DError SoftRasterizerRenderer::ApplyRenderingSettings(const GFX3D_State &renderState)
{
	this->_enableHighPrecisionColorInterpolation = CommonSettings.GFX3D_HighResolutionInterpolateColor;
	this->_enableLineHack = CommonSettings.GFX3D_LineHack;
	this->_enableFragmentSamplingHack = CommonSettings.GFX3D_TXTHack;
	
	return Render3D::ApplyRenderingSettings(renderState);
}

Render3DError SoftRasterizerRenderer::BeginRender(const GFX3D &engine)
{
	// Force all threads to finish before rendering with new data
	for (size_t i = 0; i < this->_threadCount; i++)
	{
		this->_task[i].finish();
	}
	
	this->_isNativePosition = (this->_framebufferWidth == GPU_FRAMEBUFFER_NATIVE_WIDTH) && (this->_framebufferHeight == GPU_FRAMEBUFFER_NATIVE_HEIGHT);
	
	// Keep the current render states for later use
	this->currentRenderState = (GFX3D_State *)&engine.renderState;
	this->_enableSmoothEdges = (this->currentRenderState->enableAntialiasing != 0) && (this->_coverage != NULL);
	if (this->_enableSmoothEdges)
		memset(this->_coverage, FULL_COVERAGE, this->_underOffset);
	
	this->_clippedPolyCount = engine.clippedPolyCount;
	this->_clippedPolyOpaqueCount = engine.clippedPolyOpaqueCount;
	memcpy(this->_clippedPolyList, engine.clippedPolyList, this->_clippedPolyCount * sizeof(CPoly));
	
	const bool doMultithreadedStateSetup = (this->_threadCount >= 2);
	
	if (doMultithreadedStateSetup)
	{
		this->_task[0].execute(&SoftRasterizer_RunGetAndLoadAllTextures, this);
		this->_task[1].execute(&SoftRasterizer_RunProcessAllVertices, this);
	}
	else
	{
		this->GetAndLoadAllTextures();
		this->ProcessAllVertices();
	}
	
	// Convert the toon table colors
	ColorspaceConvertBuffer555To6665Opaque<false, false>(engine.renderState.u16ToonTable, (u32 *)this->toonColor32LUT, 32);
	
	if (this->_enableEdgeMark)
	{
		this->_UpdateEdgeMarkColorTable(this->currentRenderState->edgeMarkColorTable);
	}
	
	if (this->_enableFog)
	{
		this->_UpdateFogTable(this->currentRenderState->fogDensityTable);
	}
	
	if (doMultithreadedStateSetup)
	{
		this->_task[1].finish();
		this->_task[0].finish();
	}
	
	return RENDER3DERROR_NOERR;
}

Render3DError SoftRasterizerRenderer::RenderGeometry()
{
	// Render the geometry
	if (this->_threadCount > 0)
	{
		if (this->_enableLineHack)
		{
			for (size_t i = 0; i < this->_threadCount; i++)
			{
				this->_task[i].execute(&SoftRasterizer_RunRasterizerUnit<true>, &this->_rasterizerUnit[i]);
			}
		}
		else
		{
			for (size_t i = 0; i < this->_threadCount; i++)
			{
				this->_task[i].execute(&SoftRasterizer_RunRasterizerUnit<false>, &this->_rasterizerUnit[i]);
			}
		}
		
		this->_renderGeometryNeedsFinish = true;
	}
	else
	{
		if (this->_enableLineHack)
		{
			SoftRasterizer_RunRasterizerUnit<true>(&this->_rasterizerUnit[0]);
		}
		else
		{
			SoftRasterizer_RunRasterizerUnit<false>(&this->_rasterizerUnit[0]);
		}
		
		this->_renderGeometryNeedsFinish = false;
		texCache.Evict(); // Since we're finishing geometry rendering here and now, also check the texture cache now.
	}
	
	//	printf("rendered %d of %d polys after backface culling\n",gfx3d.polylist->count-culled,gfx3d.polylist->count);
	
	return RENDER3DERROR_NOERR;
}

void SoftRasterizerRenderer::_UpdateEdgeMarkColorTable(const u16 *edgeMarkColorTable)
{
	//TODO: need to test and find out whether these get grabbed at flush time, or at render time
	//we can do this by rendering a 3d frame and then freezing the system, but only changing the edge mark colors
	for (size_t i = 0; i < 8; i++)
	{
		this->_edgeMarkTable[i].color = COLOR555TO6665(edgeMarkColorTable[i] & 0x7FFF, (this->currentRenderState->enableAntialiasing) ? 0x10 : 0x1F);
		
		//zero 20-jun-2013 - this doesnt make any sense. at least, it should be related to the 0x8000 bit. if this is undocumented behaviour, lets write about which scenario proves it here, or which scenario is requiring this code.
		//// this seems to be the only thing that selectively disables edge marking
		//_edgeMarkDisabled[i] = (col == 0x7FFF);
		this->_edgeMarkDisabled[i] = false;
	}
}

void SoftRasterizerRenderer::_UpdateFogTable(const u8 *fogDensityTable)
{
#if 0
	//TODO - this might be a little slow;
	//we might need to hash all the variables and only recompute this when something changes
	const int increment = (0x400 >> shift);
	for (u32 i = 0; i < 32768; i++)
	{
		if (i < offset)
		{
			this->_fogTable[i] = densityTable[0];
			continue;
		}
		
		for (int j = 0; j < 32; j++)
		{
			u32 value = offset + increment*(j+1);
			if (i <= value)
			{
				if (j == 0)
				{
					this->_fogTable[i] = densityTable[0];
					goto done;
				}
				else
				{
					this->_fogTable[i] = ((value-i)*(densityTable[j-1]) + (increment-(value-i))*(densityTable[j]))/increment;
					goto done;
				}
			}
		}
		this->_fogTable[i] = (densityTable[31]);
	done: ;
	}
#else
	// this should behave exactly the same as the previous loop,
	// except much faster. (because it's not a 2d loop and isn't so branchy either)
	// maybe it's fast enough to not need to be cached, now.
	const int increment = ((1 << 10) >> this->currentRenderState->fogShift);
	const int incrementDivShift = 10 - this->currentRenderState->fogShift;
	u32 fogOffset = min<u32>(max<u32>(this->currentRenderState->fogOffset, 0), 32768);
	u32 iMin = min<u32>(32768, (( 1 + 1) << incrementDivShift) + fogOffset + 1 - increment);
	u32 iMax = min<u32>(32768, ((32 + 1) << incrementDivShift) + fogOffset + 1 - increment);
	assert(iMin <= iMax);
	
	// If the fog factor is 127, then treat it as 128.
	u8 fogFactor = (fogDensityTable[0] == 127) ? 128 : fogDensityTable[0];
	memset(this->_fogTable, fogFactor, iMin);
	
	for(u32 i = iMin; i < iMax; i++)
	{
		int num = (i - fogOffset + (increment-1));
		int j = (num >> incrementDivShift) - 1;
		u32 value = (num & ~(increment-1)) + fogOffset;
		u32 diff = value - i;
		assert(j >= 1 && j < 32);
		fogFactor = ((diff*(fogDensityTable[j-1]) + (increment-diff)*(fogDensityTable[j])) >> incrementDivShift);
		this->_fogTable[i] = (fogFactor == 127) ? 128 : fogFactor;
	}
	
	fogFactor = (fogDensityTable[31] == 127) ? 128 : fogDensityTable[31];
	memset(this->_fogTable+iMax, fogFactor, 32768-iMax);
#endif
}

Render3DError SoftRasterizerRenderer::RenderEdgeMarkingAndFog(const SoftRasterizerPostProcessParams &param)
{
	for (size_t i = param.startLine * this->_framebufferWidth, y = param.startLine; y < param.endLine; y++)
	{
		for (size_t x = 0; x < this->_framebufferWidth; x++, i++)
		{
			FragmentColor &dstColor = this->_framebufferColor[i];
			const u32 depth = this->_framebufferAttributes->depth[i];
			const u8 polyID = this->_framebufferAttributes->opaquePolyID[i];
			bool isCrossed = this->_enableSmoothEdges && (this->_coverage[i] != FULL_COVERAGE);
			
			if (param.enableEdgeMarking)
			{
				// a good test case for edge marking is Sonic Rush:
				// - the edges are completely sharp/opaque on the very brief title screen intro,
				// - the level-start intro gets a pseudo-antialiasing effect around the silhouette,
				// - the character edges in-level are clearly transparent, and also show well through shield powerups.
				
				if (!this->_edgeMarkDisabled[polyID>>3] && this->_framebufferAttributes->isTranslucentPoly[i] == 0)
				{
					const bool isEdgeMarkingClearValues = ((polyID != this->_clearAttributes.opaquePolyID) && (depth < this->_clearAttributes.depth));
					
					//DUO POCKET: like the console, draw the outline on the border of the nearest object, in the color of its own
					//group. It used to be drawn around the object, one pixel too far out.
					const u8 *polyIDs = this->_framebufferAttributes->opaquePolyID;
					const u32 *depths = this->_framebufferAttributes->depth;
					const bool right = (x >= this->_framebufferWidth-1)  ? isEdgeMarkingClearValues : ((polyID != polyIDs[i+1])                       && (depth < depths[i+1]));
					const bool down  = (y >= this->_framebufferHeight-1) ? isEdgeMarkingClearValues : ((polyID != polyIDs[i+this->_framebufferWidth]) && (depth < depths[i+this->_framebufferWidth]));
					const bool left  = (x < 1)                           ? isEdgeMarkingClearValues : ((polyID != polyIDs[i-1])                       && (depth < depths[i-1]));
					const bool up    = (y < 1)                           ? isEdgeMarkingClearValues : ((polyID != polyIDs[i-this->_framebufferWidth]) && (depth < depths[i-this->_framebufferWidth]));
					
					const FragmentColor edgeMarkColor = this->_edgeMarkTable[polyID >> 3];
					
					if (right || down || left || up)
					{
						if (this->_enableSmoothEdges)
						{
							//DUO POCKET: with smooth edges, the console mixes the outline evenly with what lies behind. When no
							//edge crosses the pixel, take that from the pixel next to it.
							if (!isCrossed)
							{
								const size_t next = (right && (x < this->_framebufferWidth-1)) ? i+1 : (down && (y < this->_framebufferHeight-1)) ? i+this->_framebufferWidth : (left && (x > 0)) ? i-1 : (up && (y > 0)) ? i-this->_framebufferWidth : i;
								const size_t under = i + this->_underOffset;
								this->_colorUnder[i] = this->_framebufferColor[next];
								this->_framebufferAttributes->depth[under] = this->_framebufferAttributes->depth[next];
								this->_framebufferAttributes->isFogged[under] = (next >= i) ? this->_framebufferAttributes->isFogged[next] : 0; // already done otherwise
								isCrossed = true;
							}
							
							dstColor.r = edgeMarkColor.r;
							dstColor.g = edgeMarkColor.g;
							dstColor.b = edgeMarkColor.b;
							dstColor.a = 0x1F;
							this->_coverage[i] = OUTLINE_COVERAGE;
						}
						else
						{
							EdgeBlend(dstColor, edgeMarkColor);
						}
					}
				}
			}
			
			if (param.enableFog)
			{
				FragmentColor fogColor;
				fogColor.color = COLOR555TO6665( param.fogColor & 0x7FFF, (param.fogColor>>16) & 0x1F );
				
				//DUO POCKET: the color underneath an edge lies further away, in its own fog
				for (size_t layer = 0; layer < ((isCrossed) ? 2 : 1); layer++)
				{
					const size_t index = (layer == 0) ? i : i + this->_underOffset;
					FragmentColor &fogDst = (layer == 0) ? dstColor : this->_colorUnder[i];
					const size_t fogIndex = this->_framebufferAttributes->depth[index] >> 9;
					assert(fogIndex < 32768);
					const u8 fog = (this->_framebufferAttributes->isFogged[index] != 0) ? this->_fogTable[fogIndex] : 0;
					
					if (!param.fogAlphaOnly)
					{
						fogDst.r = ( (128-fog)*fogDst.r + fogColor.r*fog ) >> 7;
						fogDst.g = ( (128-fog)*fogDst.g + fogColor.g*fog ) >> 7;
						fogDst.b = ( (128-fog)*fogDst.b + fogColor.b*fog ) >> 7;
					}
					
					fogDst.a = ( (128-fog)*fogDst.a + fogColor.a*fog ) >> 7;
				}
			}
		}
	}
	
	return RENDER3DERROR_NOERR;
}

void SoftRasterizerRenderer::_SetSmoothBuffers(const size_t pixelCount)
{
	free_aligned(this->_coverage);
	free_aligned(this->_colorUnder);
	free_aligned(this->_isOutlineKept);
	
	this->_underOffset = pixelCount;
	this->_coverage = (u8 *)malloc_alignedPage(pixelCount * 2);
	this->_colorUnder = (FragmentColor *)malloc_alignedPage(pixelCount * sizeof(FragmentColor));
	this->_isOutlineKept = (u8 *)malloc_alignedPage(pixelCount);
	memset(this->_isOutlineKept, 0, pixelCount);
	memset(this->_coverage, FULL_COVERAGE, pixelCount * 2);
	memset(this->_colorUnder, 0, pixelCount * sizeof(FragmentColor));
}

//DUO POCKET: the outline takes the outermost pixel of an object. The next one can be crossed by the same edge: it has to be
//solid, or the background would show between the outline and the object.
bool SoftRasterizerRenderer::_IsBehindOutline(const size_t i) const
{
	if (this->_coverage[i] == OUTLINE_COVERAGE)
		return false;
	
	const s32 width = (s32)this->_framebufferWidth, height = (s32)this->_framebufferHeight;
	const s32 x = (s32)(i % this->_framebufferWidth), y = (s32)(i / this->_framebufferWidth);
	const u8 polyID = this->_framebufferAttributes->opaquePolyID[i];
	
	for (s32 ny = max(0, y - 1); ny <= min(height - 1, y + 1); ny++)
	{
		for (s32 nx = max(0, x - 1); nx <= min(width - 1, x + 1); nx++)
		{
			const size_t n = ((size_t)ny * width) + nx;
			if ((this->_coverage[n] == OUTLINE_COVERAGE) && (this->_framebufferAttributes->opaquePolyID[n] == polyID))
				return true;
		}
	}
	
	return false;
}

//DUO POCKET: last step of the smooth edges, mixes the two colors of the pixels crossed by an edge.
void SoftRasterizerRenderer::_MixSmoothEdges()
{
	//Where nothing was drawn in 3D underneath, the 2D layers show through. When the game does not let them mix with the
	//3D picture, any trace of color comes out solid: keep there the sharp outline that objects have without smoothing.
	const bool canMix2D = (T1ReadWord(MMU.ARM9_REG, 0x050) & 0x3F00) != 0;
	const u8 *coverage = this->_coverage;
	size_t i = 0;
	
	while (i < this->_framebufferPixCount)
	{
#ifdef ENABLE_SSE2
		if ( ((i & 15) == 0) && ((i + 16) <= this->_framebufferPixCount) &&
		     (_mm_movemask_epi8(_mm_cmpeq_epi8(_mm_loadu_si128((const __m128i *)(coverage + i)), _mm_set1_epi8(FULL_COVERAGE))) == 0xFFFF) )
		{
			i += 16;
			continue;
		}
#endif
		if ( (coverage[i] != FULL_COVERAGE) && !(this->_enableEdgeMark && this->_IsBehindOutline(i)) )
		{
			FragmentColor &top = this->_framebufferColor[i];
			const FragmentColor under = this->_colorUnder[i];
			const u32 covered = coverage[i] & FULL_COVERAGE;
			
			if ((under.a == 0) && !canMix2D)
			{
				if ((covered < 16) && !this->_isOutlineKept[i])
					top.a = 0;
			}
			else
			{
				top = SmoothMix(top, covered, under, FULL_COVERAGE - covered);
			}
		}
		
		i++;
	}
}

SoftRasterizerTexture* SoftRasterizerRenderer::GetLoadedTextureFromPolygon(const POLY &thePoly, bool enableTexturing)
{
	SoftRasterizerTexture *theTexture = (SoftRasterizerTexture *)texCache.GetTexture(thePoly.texParam, thePoly.texPalette);
	if (theTexture == NULL)
	{
		theTexture = new SoftRasterizerTexture(thePoly.texParam, thePoly.texPalette);
		texCache.Add(theTexture);
	}
	
	const NDSTextureFormat packFormat = theTexture->GetPackFormat();
	const bool isTextureEnabled = ( (packFormat != TEXMODE_NONE) && enableTexturing );
	
	theTexture->SetSamplingEnabled(isTextureEnabled);
	
	if (theTexture->IsLoadNeeded() && isTextureEnabled)
	{
		theTexture->SetUseDeposterize(this->_enableTextureDeposterize);
		theTexture->SetScalingFactor(this->_textureScalingFactor);
		theTexture->Load();
	}
	
	return theTexture;
}

Render3DError SoftRasterizerRenderer::ClearUsingImage(const u16 *__restrict colorBuffer, const u32 *__restrict depthBuffer, const u8 *__restrict fogBuffer, const u8 opaquePolyID)
{
	const size_t xRatio = (size_t)((GPU_FRAMEBUFFER_NATIVE_WIDTH << 16) / this->_framebufferWidth) + 1;
	const size_t yRatio = (size_t)((GPU_FRAMEBUFFER_NATIVE_HEIGHT << 16) / this->_framebufferHeight) + 1;
	
	for (size_t y = 0, iw = 0; y < this->_framebufferHeight; y++)
	{
		const size_t readLine = (size_t)(((y * yRatio) >> 16) * GPU_FRAMEBUFFER_NATIVE_WIDTH);
		
		for (size_t x = 0; x < this->_framebufferWidth; x++, iw++)
		{
			const size_t ir = readLine + ((x * xRatio) >> 16);
			
			this->_framebufferColor[iw].color = COLOR555TO6665(colorBuffer[ir] & 0x7FFF, (colorBuffer[ir] >> 15) * 0x1F);
			this->_framebufferAttributes->depth[iw] = depthBuffer[ir];
			this->_framebufferAttributes->isFogged[iw] = fogBuffer[ir];
			this->_framebufferAttributes->opaquePolyID[iw] = opaquePolyID;
			this->_framebufferAttributes->translucentPolyID[iw] = kUnsetTranslucentPolyID;
			this->_framebufferAttributes->isTranslucentPoly[iw] = 0;
			this->_framebufferAttributes->polyFacing[iw] = PolyFacing_Unwritten;
			this->_framebufferAttributes->stencil[iw] = 0;
		}
	}
	
	return RENDER3DERROR_NOERR;
}

void SoftRasterizerRenderer::ClearUsingValues_Execute(const size_t startPixel, const size_t endPixel)
{
	for (size_t i = startPixel; i < endPixel; i++)
	{
		this->_framebufferColor[i] = this->_clearColor6665;
		this->_framebufferAttributes->SetAtIndex(i, this->_clearAttributes);
	}
}

Render3DError SoftRasterizerRenderer::ClearUsingValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes)
{
	const bool doMultithreadedClear = (this->_threadCount > 0);
	
	if (doMultithreadedClear)
	{
		for (size_t threadIndex = 0; threadIndex < this->_threadCount; threadIndex++)
		{
			this->_task[threadIndex].execute(&SoftRasterizer_RunClearUsingValues, &this->_threadClearParam[threadIndex]);
		}
	}
	else
	{
		this->ClearUsingValues_Execute(0, this->_framebufferPixCount);
	}
	
	if (doMultithreadedClear)
	{
		for (size_t threadIndex = 0; threadIndex < this->_threadCount; threadIndex++)
		{
			this->_task[threadIndex].finish();
		}
	}
	
	return RENDER3DERROR_NOERR;
}

Render3DError SoftRasterizerRenderer::Reset()
{
	if (this->_threadCount > 0)
	{
		for (size_t i = 0; i < this->_threadCount; i++)
		{
			this->_task[i].finish();
		}
	}
	
	this->_renderGeometryNeedsFinish = false;
	
	texCache.Reset();
	
	return RENDER3DERROR_NOERR;
}

Render3DError SoftRasterizerRenderer::EndRender()
{
	// If we're not multithreaded, then just do the post-processing steps now.
	if (!this->_renderGeometryNeedsFinish)
	{
		if (this->_enableEdgeMark || this->_enableFog)
		{
			this->_threadPostprocessParam[0].enableEdgeMarking = this->_enableEdgeMark;
			this->_threadPostprocessParam[0].enableFog = this->_enableFog;
			this->_threadPostprocessParam[0].fogColor = this->currentRenderState->fogColor;
			this->_threadPostprocessParam[0].fogAlphaOnly = this->currentRenderState->enableFogAlphaOnly;
			
			this->RenderEdgeMarkingAndFog(this->_threadPostprocessParam[0]);
		}
		
		if (this->_enableSmoothEdges)
			this->_MixSmoothEdges();
	}
	
	return RENDER3DERROR_NOERR;
}

Render3DError SoftRasterizerRenderer::RenderFinish()
{
	if (!this->_renderNeedsFinish)
	{
		return RENDER3DERROR_NOERR;
	}
	
	if (this->_renderGeometryNeedsFinish)
	{
		// Allow for the geometry rendering to finish.
		this->_renderGeometryNeedsFinish = false;
		for (size_t i = 0; i < this->_threadCount; i++)
		{
			this->_task[i].finish();
		}
		
		// Now that geometry rendering is finished on all threads, check the texture cache.
		texCache.Evict();
		
		// Do multithreaded post-processing.
		if (this->_enableEdgeMark || this->_enableFog)
		{
			for (size_t i = 0; i < this->_threadCount; i++)
			{
				this->_threadPostprocessParam[i].enableEdgeMarking = this->_enableEdgeMark;
				this->_threadPostprocessParam[i].enableFog = this->_enableFog;
				this->_threadPostprocessParam[i].fogColor = this->currentRenderState->fogColor;
				this->_threadPostprocessParam[i].fogAlphaOnly = this->currentRenderState->enableFogAlphaOnly;
				
				this->_task[i].execute(&SoftRasterizer_RunRenderEdgeMarkAndFog, &this->_threadPostprocessParam[i]);
			}
			
			// Allow for post-processing to finish.
			for (size_t i = 0; i < this->_threadCount; i++)
			{
				this->_task[i].finish();
			}
		}
		
		if (this->_enableSmoothEdges)
			this->_MixSmoothEdges();
	}
	
	this->_renderNeedsFlushMain = true;
	this->_renderNeedsFlush16 = true;
	
	return RENDER3DERROR_NOERR;
}

Render3DError SoftRasterizerRenderer::RenderFlush(bool willFlushBuffer32, bool willFlushBuffer16)
{
	if (!this->_isPoweredOn)
	{
		return RENDER3DERROR_NOERR;
	}
	
	FragmentColor *framebufferMain = (willFlushBuffer32 && (this->_outputFormat == NDSColorFormat_BGR888_Rev)) ? GPU->GetEngineMain()->Get3DFramebufferMain() : NULL;
	u16 *framebuffer16 = (willFlushBuffer16) ? GPU->GetEngineMain()->Get3DFramebuffer16() : NULL;
	this->FlushFramebuffer(this->_framebufferColor, framebufferMain, framebuffer16);
	
	return RENDER3DERROR_NOERR;
}

Render3DError SoftRasterizerRenderer::SetFramebufferSize(size_t w, size_t h)
{
	Render3DError error = Render3D::SetFramebufferSize(w, h);
	if (error != RENDER3DERROR_NOERR)
	{
		return RENDER3DERROR_NOERR;
	}
	
	delete this->_framebufferAttributes;
	this->_framebufferAttributes = new FragmentAttributesBuffer(w * h * 2);
	this->_SetSmoothBuffers(w * h);
	
	const size_t pixCount = (this->_framebufferSIMDPixCount > 0) ? this->_framebufferSIMDPixCount : this->_framebufferPixCount;
	
	if (this->_threadCount == 0)
	{
		this->_customLinesPerThread = h;
		this->_customPixelsPerThread = pixCount;
		
		this->_threadPostprocessParam[0].startLine = 0;
		this->_threadPostprocessParam[0].endLine = h;
		
		this->_threadClearParam[0].startPixel = 0;
		this->_threadClearParam[0].endPixel = pixCount;
		
		this->_rasterizerUnit[0].SetSLI(this->_threadPostprocessParam[0].startLine, this->_threadPostprocessParam[0].endLine, false);
	}
	else
	{
		this->_customLinesPerThread = h / this->_threadCount;
		this->_customPixelsPerThread = pixCount / this->_threadCount;
		
		for (size_t i = 0; i < this->_threadCount; i++)
		{
			this->_threadPostprocessParam[i].startLine = i * this->_customLinesPerThread;
			this->_threadPostprocessParam[i].endLine = (i < this->_threadCount - 1) ? (i + 1) * this->_customLinesPerThread : h;
			
			this->_threadClearParam[i].startPixel = i * this->_customPixelsPerThread;
			this->_threadClearParam[i].endPixel = (i < this->_threadCount - 1) ? (i + 1) * this->_customPixelsPerThread : pixCount;
			
			this->_rasterizerUnit[i].SetSLI(this->_threadPostprocessParam[i].startLine, this->_threadPostprocessParam[i].endLine, false);
		}
	}
	
	return RENDER3DERROR_NOERR;
}

#if defined(ENABLE_AVX) || defined(ENABLE_SSE2) || defined(ENABLE_ALTIVEC)

template <size_t SIMDBYTES>
SoftRasterizer_SIMD<SIMDBYTES>::SoftRasterizer_SIMD()
{
	if (_threadCount == 0)
	{
		_threadClearParam[0].renderer = this;
		_threadClearParam[0].startPixel = 0;
		_threadClearParam[0].endPixel = _framebufferSIMDPixCount;
	}
	else
	{
		const size_t pixelsPerThread = ((_framebufferSIMDPixCount / SIMDBYTES) / _threadCount) * SIMDBYTES;
		
		for (size_t i = 0; i < _threadCount; i++)
		{
			_threadClearParam[i].renderer = this;
			_threadClearParam[i].startPixel = i * pixelsPerThread;
			_threadClearParam[i].endPixel = (i < _threadCount - 1) ? (i + 1) * pixelsPerThread : _framebufferSIMDPixCount;
		}
	}
}

template <size_t SIMDBYTES>
Render3DError SoftRasterizer_SIMD<SIMDBYTES>::ClearUsingValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes)
{
	this->LoadClearValues(clearColor6665, clearAttributes);
	
	const bool doMultithreadedClear = (this->_threadCount > 0);
	
	if (doMultithreadedClear)
	{
		for (size_t threadIndex = 0; threadIndex < this->_threadCount; threadIndex++)
		{
			this->_task[threadIndex].execute(&SoftRasterizer_RunClearUsingValues, &this->_threadClearParam[threadIndex]);
		}
	}
	else
	{
		this->ClearUsingValues_Execute(0, this->_framebufferSIMDPixCount);
	}
	
#pragma LOOPVECTORIZE_DISABLE
	for (size_t i = this->_framebufferSIMDPixCount; i < this->_framebufferPixCount; i++)
	{
		this->_framebufferColor[i] = clearColor6665;
		this->_framebufferAttributes->SetAtIndex(i, clearAttributes);
	}
	
	if (doMultithreadedClear)
	{
		for (size_t threadIndex = 0; threadIndex < this->_threadCount; threadIndex++)
		{
			this->_task[threadIndex].finish();
		}
	}
	
	return RENDER3DERROR_NOERR;
}

template <size_t SIMDBYTES>
Render3DError SoftRasterizer_SIMD<SIMDBYTES>::SetFramebufferSize(size_t w, size_t h)
{
	Render3DError error = Render3D_SIMD<SIMDBYTES>::SetFramebufferSize(w, h);
	if (error != RENDER3DERROR_NOERR)
	{
		return RENDER3DERROR_NOERR;
	}
	
	delete this->_framebufferAttributes;
	this->_framebufferAttributes = new FragmentAttributesBuffer(w * h * 2);
	this->_SetSmoothBuffers(w * h);
	
	const size_t pixCount = (this->_framebufferSIMDPixCount > 0) ? this->_framebufferSIMDPixCount : this->_framebufferPixCount;
	
	if (this->_threadCount == 0)
	{
		this->_customLinesPerThread = h;
		this->_customPixelsPerThread = pixCount;
		
		this->_threadPostprocessParam[0].startLine = 0;
		this->_threadPostprocessParam[0].endLine = h;
		
		this->_threadClearParam[0].startPixel = 0;
		this->_threadClearParam[0].endPixel = pixCount;
		
		this->_rasterizerUnit[0].SetSLI(this->_threadPostprocessParam[0].startLine, this->_threadPostprocessParam[0].endLine, false);
	}
	else
	{
		const size_t pixelsPerThread = ((pixCount / SIMDBYTES) / this->_threadCount) * SIMDBYTES;
		
		this->_customLinesPerThread = h / this->_threadCount;
		this->_customPixelsPerThread = pixelsPerThread / this->_threadCount;
		
		for (size_t i = 0; i < this->_threadCount; i++)
		{
			this->_threadPostprocessParam[i].startLine = i * this->_customLinesPerThread;
			this->_threadPostprocessParam[i].endLine = (i < this->_threadCount - 1) ? (i + 1) * this->_customLinesPerThread : h;
			
			this->_threadClearParam[i].startPixel = i * pixelsPerThread;
			this->_threadClearParam[i].endPixel = (i < this->_threadCount - 1) ? (i + 1) * pixelsPerThread : pixCount;
			
			this->_rasterizerUnit[i].SetSLI(this->_threadPostprocessParam[i].startLine, this->_threadPostprocessParam[i].endLine, false);
		}
	}
	
	return RENDER3DERROR_NOERR;
}

#endif

#if defined(ENABLE_AVX)

void SoftRasterizerRenderer_AVX::LoadClearValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes)
{
	this->_clearColor_v256u32					= _mm256_set1_epi32(clearColor6665.color);
	this->_clearDepth_v256u32					= _mm256_set1_epi32(clearAttributes.depth);
	this->_clearAttrOpaquePolyID_v256u8			= _mm256_set1_epi8(clearAttributes.opaquePolyID);
	this->_clearAttrTranslucentPolyID_v256u8	= _mm256_set1_epi8(clearAttributes.translucentPolyID);
	this->_clearAttrStencil_v256u8				= _mm256_set1_epi8(clearAttributes.stencil);
	this->_clearAttrIsFogged_v256u8				= _mm256_set1_epi8(clearAttributes.isFogged);
	this->_clearAttrIsTranslucentPoly_v256u8	= _mm256_set1_epi8(clearAttributes.isTranslucentPoly);
	this->_clearAttrPolyFacing_v256u8			= _mm256_set1_epi8(clearAttributes.polyFacing);
}

void SoftRasterizerRenderer_AVX::ClearUsingValues_Execute(const size_t startPixel, const size_t endPixel)
{
	for (size_t i = startPixel; i < endPixel; i+=32)
	{
		_mm256_stream_si256((v256u32 *)(this->_framebufferColor + i +  0), this->_clearColor_v256u32);
		_mm256_stream_si256((v256u32 *)(this->_framebufferColor + i +  8), this->_clearColor_v256u32);
		_mm256_stream_si256((v256u32 *)(this->_framebufferColor + i + 16), this->_clearColor_v256u32);
		_mm256_stream_si256((v256u32 *)(this->_framebufferColor + i + 24), this->_clearColor_v256u32);
		
		_mm256_stream_si256((v256u32 *)(this->_framebufferAttributes->depth + i +  0), this->_clearDepth_v256u32);
		_mm256_stream_si256((v256u32 *)(this->_framebufferAttributes->depth + i +  8), this->_clearDepth_v256u32);
		_mm256_stream_si256((v256u32 *)(this->_framebufferAttributes->depth + i + 16), this->_clearDepth_v256u32);
		_mm256_stream_si256((v256u32 *)(this->_framebufferAttributes->depth + i + 24), this->_clearDepth_v256u32);
		
		_mm256_stream_si256((v256u8 *)(this->_framebufferAttributes->opaquePolyID + i), this->_clearAttrOpaquePolyID_v256u8);
		_mm256_stream_si256((v256u8 *)(this->_framebufferAttributes->translucentPolyID + i), this->_clearAttrTranslucentPolyID_v256u8);
		_mm256_stream_si256((v256u8 *)(this->_framebufferAttributes->stencil + i), this->_clearAttrStencil_v256u8);
		_mm256_stream_si256((v256u8 *)(this->_framebufferAttributes->isFogged + i), this->_clearAttrIsFogged_v256u8);
		_mm256_stream_si256((v256u8 *)(this->_framebufferAttributes->isTranslucentPoly + i), this->_clearAttrIsTranslucentPoly_v256u8);
		_mm256_stream_si256((v256u8 *)(this->_framebufferAttributes->polyFacing + i), this->_clearAttrPolyFacing_v256u8);
	}
}

#elif defined(ENABLE_SSE2)

void SoftRasterizerRenderer_SSE2::LoadClearValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes)
{
	this->_clearColor_v128u32					= _mm_set1_epi32(clearColor6665.color);
	this->_clearDepth_v128u32					= _mm_set1_epi32(clearAttributes.depth);
	this->_clearAttrOpaquePolyID_v128u8			= _mm_set1_epi8(clearAttributes.opaquePolyID);
	this->_clearAttrTranslucentPolyID_v128u8	= _mm_set1_epi8(clearAttributes.translucentPolyID);
	this->_clearAttrStencil_v128u8				= _mm_set1_epi8(clearAttributes.stencil);
	this->_clearAttrIsFogged_v128u8				= _mm_set1_epi8(clearAttributes.isFogged);
	this->_clearAttrIsTranslucentPoly_v128u8	= _mm_set1_epi8(clearAttributes.isTranslucentPoly);
	this->_clearAttrPolyFacing_v128u8			= _mm_set1_epi8(clearAttributes.polyFacing);
}

void SoftRasterizerRenderer_SSE2::ClearUsingValues_Execute(const size_t startPixel, const size_t endPixel)
{
	for (size_t i = startPixel; i < endPixel; i+=16)
	{
		_mm_stream_si128((v128u32 *)(this->_framebufferColor + i +  0), this->_clearColor_v128u32);
		_mm_stream_si128((v128u32 *)(this->_framebufferColor + i +  4), this->_clearColor_v128u32);
		_mm_stream_si128((v128u32 *)(this->_framebufferColor + i +  8), this->_clearColor_v128u32);
		_mm_stream_si128((v128u32 *)(this->_framebufferColor + i + 12), this->_clearColor_v128u32);
		
		_mm_stream_si128((v128u32 *)(this->_framebufferAttributes->depth + i +  0), this->_clearDepth_v128u32);
		_mm_stream_si128((v128u32 *)(this->_framebufferAttributes->depth + i +  4), this->_clearDepth_v128u32);
		_mm_stream_si128((v128u32 *)(this->_framebufferAttributes->depth + i +  8), this->_clearDepth_v128u32);
		_mm_stream_si128((v128u32 *)(this->_framebufferAttributes->depth + i + 12), this->_clearDepth_v128u32);
		
		_mm_stream_si128((v128u8 *)(this->_framebufferAttributes->opaquePolyID + i), this->_clearAttrOpaquePolyID_v128u8);
		_mm_stream_si128((v128u8 *)(this->_framebufferAttributes->translucentPolyID + i), this->_clearAttrTranslucentPolyID_v128u8);
		_mm_stream_si128((v128u8 *)(this->_framebufferAttributes->stencil + i), this->_clearAttrStencil_v128u8);
		_mm_stream_si128((v128u8 *)(this->_framebufferAttributes->isFogged + i), this->_clearAttrIsFogged_v128u8);
		_mm_stream_si128((v128u8 *)(this->_framebufferAttributes->isTranslucentPoly + i), this->_clearAttrIsTranslucentPoly_v128u8);
		_mm_stream_si128((v128u8 *)(this->_framebufferAttributes->polyFacing + i), this->_clearAttrPolyFacing_v128u8);
	}
}

#elif defined(ENABLE_ALTIVEC)

void SoftRasterizerRenderer_Altivec::LoadClearValues(const FragmentColor &clearColor6665, const FragmentAttributes &clearAttributes)
{
	this->_clearColor_v128u32					= (v128u32){clearColor6665.color,clearColor6665.color,clearColor6665.color,clearColor6665.color};
	this->_clearDepth_v128u32					= (v128u32){clearAttributes.depth,clearAttributes.depth,clearAttributes.depth,clearAttributes.depth};
	
	this->_clearAttrOpaquePolyID_v128u8			= (v128u8){clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,
												           clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,
												           clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,
												           clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,clearAttributes.opaquePolyID,clearAttributes.opaquePolyID};
	
	this->_clearAttrTranslucentPolyID_v128u8	= (v128u8){clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,
												           clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,
												           clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,
												           clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,clearAttributes.translucentPolyID,clearAttributes.translucentPolyID};
	
	this->_clearAttrStencil_v128u8	= (v128u8){clearAttributes.stencil,clearAttributes.stencil,clearAttributes.stencil,clearAttributes.stencil,
									           clearAttributes.stencil,clearAttributes.stencil,clearAttributes.stencil,clearAttributes.stencil,
									           clearAttributes.stencil,clearAttributes.stencil,clearAttributes.stencil,clearAttributes.stencil,
									           clearAttributes.stencil,clearAttributes.stencil,clearAttributes.stencil,clearAttributes.stencil};
	
	this->_clearAttrIsFogged_v128u8	= (v128u8){clearAttributes.isFogged,clearAttributes.isFogged,clearAttributes.isFogged,clearAttributes.isFogged,
									           clearAttributes.isFogged,clearAttributes.isFogged,clearAttributes.isFogged,clearAttributes.isFogged,
									           clearAttributes.isFogged,clearAttributes.isFogged,clearAttributes.isFogged,clearAttributes.isFogged,
									           clearAttributes.isFogged,clearAttributes.isFogged,clearAttributes.isFogged,clearAttributes.isFogged};
	
	this->_clearAttrIsTranslucentPoly_v128u8	= (v128u8){clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,
												           clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,
												           clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,
												           clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly,clearAttributes.isTranslucentPoly};
	
	this->_clearAttrPolyFacing_v128u8	= (v128u8){clearAttributes.polyFacing,clearAttributes.polyFacing,clearAttributes.polyFacing,clearAttributes.polyFacing,
										           clearAttributes.polyFacing,clearAttributes.polyFacing,clearAttributes.polyFacing,clearAttributes.polyFacing,
										           clearAttributes.polyFacing,clearAttributes.polyFacing,clearAttributes.polyFacing,clearAttributes.polyFacing,
										           clearAttributes.polyFacing,clearAttributes.polyFacing,clearAttributes.polyFacing,clearAttributes.polyFacing};
}

void SoftRasterizerRenderer_Altivec::ClearUsingValues_Execute(const size_t startPixel, const size_t endPixel)
{
	for (size_t i = startPixel; i < endPixel; i+=16)
	{
		vec_st(this->_clearColor_v128u32, (i * 4) +  0, this->_framebufferColor);
		vec_st(this->_clearColor_v128u32, (i * 4) + 16, this->_framebufferColor);
		vec_st(this->_clearColor_v128u32, (i * 4) + 32, this->_framebufferColor);
		vec_st(this->_clearColor_v128u32, (i * 4) + 48, this->_framebufferColor);
		
		vec_st(this->_clearDepth_v128u32, (i * 4) +  0, this->_framebufferAttributes->depth);
		vec_st(this->_clearDepth_v128u32, (i * 4) + 16, this->_framebufferAttributes->depth);
		vec_st(this->_clearDepth_v128u32, (i * 4) + 32, this->_framebufferAttributes->depth);
		vec_st(this->_clearDepth_v128u32, (i * 4) + 48, this->_framebufferAttributes->depth);
		
		vec_st(this->_clearAttrOpaquePolyID_v128u8, i, this->_framebufferAttributes->opaquePolyID);
		vec_st(this->_clearAttrTranslucentPolyID_v128u8, i, this->_framebufferAttributes->translucentPolyID);
		vec_st(this->_clearAttrStencil_v128u8, i, this->_framebufferAttributes->stencil);
		vec_st(this->_clearAttrIsFogged_v128u8, i, this->_framebufferAttributes->isFogged);
		vec_st(this->_clearAttrIsTranslucentPoly_v128u8, i, this->_framebufferAttributes->isTranslucentPoly);
		vec_st(this->_clearAttrPolyFacing_v128u8, i, this->_framebufferAttributes->polyFacing);
	}
}

#endif
