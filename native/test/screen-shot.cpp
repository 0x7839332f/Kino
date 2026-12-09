// seyir-screen-shot.exe <output.png> [output-index]  (test tool, not shipped)
// Captures one monitor with DXGI Desktop Duplication, which also sees
// exclusive fullscreen swap chains, and writes a PNG via WIC.
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wincodec.h>
#include <cstdio>
#include <cwchar>

#define CHECK(x) do { HRESULT hr_ = (x); if (FAILED(hr_)) { fprintf(stderr, "%s failed 0x%08lx\n", #x, hr_); return 1; } } while (0)

int wmain(int argc, wchar_t** argv) {
  if (argc < 2) return 2;
  const UINT index = argc > 2 ? static_cast<UINT>(_wtoi(argv[2])) : 0;
  CHECK(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
  ID3D11Device* device = nullptr;
  ID3D11DeviceContext* context = nullptr;
  CHECK(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &device, nullptr, &context));
  IDXGIDevice* dxgi = nullptr;
  IDXGIAdapter* adapter = nullptr;
  CHECK(device->QueryInterface(IID_PPV_ARGS(&dxgi)));
  CHECK(dxgi->GetAdapter(&adapter));
  IDXGIOutput* output = nullptr;
  // Search every adapter for the requested output index across the system.
  IDXGIFactory1* factory = nullptr;
  CHECK(CreateDXGIFactory1(IID_PPV_ARGS(&factory)));
  UINT seen = 0;
  IDXGIAdapter1* found = nullptr;
  for (UINT a = 0; !output; ++a) {
    IDXGIAdapter1* candidate = nullptr;
    if (factory->EnumAdapters1(a, &candidate) == DXGI_ERROR_NOT_FOUND) break;
    for (UINT o = 0; !output; ++o) {
      IDXGIOutput* item = nullptr;
      if (candidate->EnumOutputs(o, &item) == DXGI_ERROR_NOT_FOUND) break;
      if (seen++ == index) { output = item; found = candidate; candidate->AddRef(); }
      else item->Release();
    }
    candidate->Release();
  }
  if (!output) { fprintf(stderr, "output not found\n"); return 1; }
  if (found) {
    device->Release(); context->Release();
    CHECK(D3D11CreateDevice(found, D3D_DRIVER_TYPE_UNKNOWN, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &device, nullptr, &context));
  }
  IDXGIOutput1* output1 = nullptr;
  CHECK(output->QueryInterface(IID_PPV_ARGS(&output1)));
  IDXGIOutputDuplication* duplication = nullptr;
  CHECK(output1->DuplicateOutput(device, &duplication));
  IDXGIResource* resource = nullptr;
  DXGI_OUTDUPL_FRAME_INFO info{};
  ID3D11Texture2D* frame = nullptr;
  for (int attempt = 0; attempt < 20; ++attempt) {
    if (resource) { resource->Release(); resource = nullptr; duplication->ReleaseFrame(); }
    if (FAILED(duplication->AcquireNextFrame(500, &info, &resource))) continue;
    if (info.LastPresentTime.QuadPart && attempt >= 2) break;
  }
  if (!resource) { fprintf(stderr, "no frame\n"); return 1; }
  CHECK(resource->QueryInterface(IID_PPV_ARGS(&frame)));
  D3D11_TEXTURE2D_DESC description{};
  frame->GetDesc(&description);
  description.Usage = D3D11_USAGE_STAGING;
  description.BindFlags = 0;
  description.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  description.MiscFlags = 0;
  ID3D11Texture2D* staging = nullptr;
  CHECK(device->CreateTexture2D(&description, nullptr, &staging));
  context->CopyResource(staging, frame);
  D3D11_MAPPED_SUBRESOURCE mapped{};
  CHECK(context->Map(staging, 0, D3D11_MAP_READ, 0, &mapped));

  IWICImagingFactory* wic = nullptr;
  CHECK(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic)));
  IWICStream* stream = nullptr;
  CHECK(wic->CreateStream(&stream));
  CHECK(stream->InitializeFromFilename(argv[1], GENERIC_WRITE));
  IWICBitmapEncoder* encoder = nullptr;
  CHECK(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder));
  CHECK(encoder->Initialize(stream, WICBitmapEncoderNoCache));
  IWICBitmapFrameEncode* target = nullptr;
  CHECK(encoder->CreateNewFrame(&target, nullptr));
  CHECK(target->Initialize(nullptr));
  CHECK(target->SetSize(description.Width, description.Height));
  WICPixelFormatGUID format = GUID_WICPixelFormat32bppBGRA;
  CHECK(target->SetPixelFormat(&format));
  // Force opaque alpha.
  auto* bytes = static_cast<BYTE*>(mapped.pData);
  for (UINT y = 0; y < description.Height; ++y)
    for (UINT x = 0; x < description.Width; ++x) bytes[y * mapped.RowPitch + x * 4 + 3] = 255;
  CHECK(target->WritePixels(description.Height, mapped.RowPitch, mapped.RowPitch * description.Height, bytes));
  CHECK(target->Commit());
  CHECK(encoder->Commit());
  printf("%ux%u\n", description.Width, description.Height);
  return 0;
}
