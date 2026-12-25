const effectiveSeed =
  typeof body.seed === 'number'
    ? body.seed
    : (Number(body.cutIdx ?? 0) + 1) * 1000 + Number(body.slotIdx ?? 0) * 137 + 17;

// 직전 슬롯 이미지와 동일 바이트/해시 감지 시 seed + 7919로 1회 재시도
if (prevImageHash && nextImageHash === prevImageHash) {
  nextResult = await callImageModel({ ...payload, seed: effectiveSeed + 7919 });
}
