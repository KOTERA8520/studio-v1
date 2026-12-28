export interface MasterSheetInput {
  key: 'faceFront' | 'faceSide' | 'bodyFront' | 'bodyBack';
  label?: string;
  imageUrl: string;
}

const SHEET_ENGLISH_BADGES: Record<MasterSheetInput['key'], string> = {
  faceFront: '1. FRONT FACE',
  faceSide: '2. SIDE PROFILE',
  bodyFront: '3. FULL BODY FRONT',
  bodyBack: '4. FULL BODY BACK',
};

async function loadImageSafe(src: string): Promise<HTMLImageElement> {
  const tryLoad = (url: string, withCors: boolean) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      if (withCors) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = (err) => reject(err);
      img.src = url;
    });

  if (src.startsWith('data:') || src.startsWith('blob:')) {
    return tryLoad(src, false);
  }

  try {
    const proxyRes = await fetch(`/api/image-proxy?url=${encodeURIComponent(src)}`);
    if (proxyRes.ok) {
      const blob = await proxyRes.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        return await tryLoad(objUrl, false);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }
  } catch {
    // fallback below
  }

  return tryLoad(src, true);
}

export async function renderCharacterMasterSheetCanvas(
  charName: string,
  sheets: MasterSheetInput[],
): Promise<HTMLCanvasElement> {
  const valid = sheets.filter((s) => Boolean(s.imageUrl));
  if (valid.length === 0) {
    throw new Error('통합 시트로 만들 생성된 캐릭터 이미지가 없습니다.');
  }

  const width = 920;
  const height = 1280;
  const pad = 16;
  const headerH = 68;
  const gap = 14;
  const cellW = Math.floor((width - pad * 2 - gap) / 2);
  const cellH = Math.floor((height - headerH - pad * 2 - gap) / 2);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('브라우저 2D 캔버스를 생성할 수 없습니다.');

  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, width, height);

  // 상단 캐릭터 마스터 시트 헤더
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, width, headerH);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, headerH);
  ctx.lineTo(width, headerH);
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 26px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`CHARACTER MASTER SHEET : ${charName || 'Character'}`, pad + 4, headerH / 2);

  const order: MasterSheetInput['key'][] = ['faceFront', 'faceSide', 'bodyFront', 'bodyBack'];

  for (let i = 0; i < order.length; i += 1) {
    const key = order[i];
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = pad + col * (cellW + gap);
    const y = headerH + pad + row * (cellH + gap);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y, cellW, cellH);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, cellW, cellH);

    const match = sheets.find((s) => s.key === key && Boolean(s.imageUrl));
    if (match?.imageUrl) {
      try {
        const img = await loadImageSafe(match.imageUrl);
        // 인물 전체(머리·발)가 잘리지 않도록 contain 비율 맞춤
        const topReserved = 36;
        const availH = cellH - topReserved - 8;
        const scale = Math.min((cellW - 12) / img.width, availH / img.height);
        const dw = Math.round(img.width * scale);
        const dh = Math.round(img.height * scale);
        const dx = x + Math.round((cellW - dw) / 2);
        const dy = y + topReserved + Math.round((availH - dh) / 2);
        ctx.drawImage(img, dx, dy, dw, dh);
      } catch {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Image load failed', x + cellW / 2, y + cellH / 2);
        ctx.textAlign = 'left';
      }
    } else {
      ctx.fillStyle = '#64748b';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Not Generated', x + cellW / 2, y + cellH / 2);
      ctx.textAlign = 'left';
    }

    // 각 슬롯 영문 식별 라벨
    ctx.fillStyle = 'rgba(2, 6, 23, 0.88)';
    ctx.fillRect(x + 6, y + 6, 210, 26);
    ctx.fillStyle = '#34d399';
    ctx.font = 'bold 14px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(SHEET_ENGLISH_BADGES[key], x + 14, y + 19);
  }

  return canvas;
}

export async function downloadCharacterMasterSheet(
  projectTitle: string,
  charName: string,
  sheets: MasterSheetInput[],
): Promise<void> {
  const canvas = await renderCharacterMasterSheetCanvas(charName, sheets);
  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${projectTitle}_${charName}_4종통합시트.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function copyCharacterMasterSheetToClipboard(
  charName: string,
  sheets: MasterSheetInput[],
): Promise<'COPIED' | 'DOWNLOADED_FALLBACK'> {
  const canvas = await renderCharacterMasterSheetCanvas(charName, sheets);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png'),
  );
  if (!blob) throw new Error('PNG 이미지 변환에 실패했습니다.');

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'COPIED';
    } catch {
      // 클립보드 권한 차단 시 파일 다운로드로 안전 폴백
    }
  }

  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = `${charName}_4종통합시트.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
  return 'DOWNLOADED_FALLBACK';
}