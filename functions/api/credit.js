// functions/api/credit.js
export async function onRequestGet(context) {
  const apiKey = context.env.OPENAI_API_KEY;

  if (!apiKey) {
    return new Response(JSON.stringify({ error: "환경변수(OPENAI_API_KEY)가 설정되지 않았습니다." }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }

  try {
    const res = await fetch("https://api.openai.com/v1/dashboard/billing/credit_grants", {
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      }
    });

    if (!res.ok) {
      throw new Error(`OpenAI API 응답 실패: ${res.status}`);
    }

    const data = await res.json();
    const remaining = (data.total_available || 0).toFixed(2);
    const total = (data.total_granted || 0).toFixed(2);

    return new Response(JSON.stringify({ remaining, total }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store"
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}
