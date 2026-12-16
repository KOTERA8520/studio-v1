"use client";

import React, { useState, useEffect } from "react";

export default function NoahCreditDashboard() {
  const [apiKey, setApiKey] = useState("");
  const [remainingBalance, setRemainingBalance] = useState("$ --.--");
  const [totalUsage, setTotalUsage] = useState("$ --.--");
  const [status, setStatus] = useState("상태: 대기 중");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const savedKey = localStorage.getItem("executive_openai_key");
    if (savedKey) {
      setApiKey(savedKey);
      fetchCreditData(savedKey);
    }
  }, []);

  const fetchCreditData = async (keyToUse?: string) => {
    const key = keyToUse || apiKey.trim();
    if (!key) {
      alert("협회장님, API 키를 입력해 주십시오.");
      return;
    }

    localStorage.setItem("executive_openai_key", key);
    setLoading(true);
    setStatus("상태: OpenAI 데이터 통신 중...");

    const now = new Date();
    const startDate = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split("T")[0];
    const endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split("T")[0];

    const proxyUrl = "https://corsproxy.io/?";
    const usageUrl = `https://api.openai.com/v1/dashboard/billing/usage?start_date=${startDate}&end_date=${endDate}`;
    const subUrl = `https://api.openai.com/v1/dashboard/billing/subscription`;

    try {
      const headers = { Authorization: `Bearer ${key}` };

      const [subRes, usageRes] = await Promise.all([
        fetch(proxyUrl + encodeURIComponent(subUrl), { headers }),
        fetch(proxyUrl + encodeURIComponent(usageUrl), { headers })
      ]);

      const subData: any = await subRes.json();
      const usageData: any = await usageRes.json();

      if (subRes.ok && usageRes.ok) {
        const hardLimit = (subData && subData.hard_limit_usd) || 0;
        const total = ((usageData && usageData.total_usage) || 0) / 100;
        const remaining = Math.max(0, hardLimit - total);

        setTotalUsage(`$${total.toFixed(2)}`);
        setRemainingBalance(`$${remaining.toFixed(2)}`);
        setStatus(`상태: 최신 동기화 완료 (${new Date().toLocaleTimeString()})`);
      } else {
        // 프로젝트 키(v1 규격) 유효성 간이 검증
        const verifyRes = await fetch(proxyUrl + encodeURIComponent("https://api.openai.com/v1/models"), { headers });
        if (verifyRes.ok) {
          setStatus("상태: API 키 활성화 확인됨 (프로젝트 키는 실시간 한도 조회가 제한될 수 있습니다).");
        } else {
          setStatus("상태: 유효하지 않은 API 키이거나 만료되었습니다.");
        }
      }
    } catch (err) {
      setStatus("상태: 통신 중 오류가 발생했습니다.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "#0f172a", color: "#f8fafc", padding: "40px 20px", display: "flex", justifyContent: "center" }}>
      <div style={{ width: "100%", maxWidth: "600px", display: "flex", flexDirection: "column", gap: "20px" }}>
        
        {/* 헤더 */}
        <div style={{ textAlign: "center", borderBottom: "1px solid #334155", paddingBottom: "15px" }}>
          <h1 style={{ margin: 0, fontSize: "1.5rem", color: "#38bdf8" }}>🏛️ 협회장님 전용 AI 관제탑</h1>
          <p style={{ margin: "5px 0 0", fontSize: "0.85rem", color: "#94a3b8" }}>사단법인 한국기술개발협회 집무실 직속 (src/app/noah/credit)</p>
        </div>

        {/* API 입력부 */}
        <div style={{ backgroundColor: "#1e293b", padding: "20px", borderRadius: "12px", border: "1px solid #334155" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "15px" }}>
            <label style={{ fontSize: "0.85rem", color: "#94a3b8" }}>OpenAI API Key (sk-...)</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-proj-로 시작하는 키를 입력하십시오"
              style={{ padding: "12px", borderRadius: "8px", border: "1px solid #334155", backgroundColor: "#0f172a", color: "#fff", fontSize: "0.95rem" }}
            />
          </div>
          <button
            onClick={() => fetchCreditData()}
            disabled={loading}
            style={{ width: "100%", padding: "12px", backgroundColor: "#38bdf8", color: "#0f172a", fontWeight: "bold", border: "none", borderRadius: "8px", cursor: "pointer", fontSize: "1rem" }}
          >
            {loading ? "조회 중..." : "⚡ 실시간 크레딧 잔액 동기화"}
          </button>
          <div style={{ fontSize: "0.8rem", color: "#64748b", marginTop: "10px" }}>{status}</div>
        </div>

        {/* 대시보드 메트릭 */}
        <div style={{ backgroundColor: "#1e293b", padding: "20px", borderRadius: "12px", border: "1px solid #334155" }}>
          <h3 style={{ margin: "0 0 15px", fontSize: "1.1rem", borderBottom: "1px solid #334155", paddingBottom: "8px" }}>📊 실시간 관제 현황</h3>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "15px" }}>
            <div style={{ backgroundColor: "#0f172a", padding: "15px", borderRadius: "8px", textAlign: "center" }}>
              <div style={{ fontSize: "0.8rem", color: "#94a3b8", marginBottom: "5px" }}>남은 크레딧 (잔액)</div>
              <div style={{ fontSize: "1.4rem", fontWeight: "bold", color: "#22c55e" }}>{remainingBalance}</div>
            </div>
            <div style={{ backgroundColor: "#0f172a", padding: "15px", borderRadius: "8px", textAlign: "center" }}>
              <div style={{ fontSize: "0.8rem", color: "#94a3b8", marginBottom: "5px" }}>이번 달 사용량</div>
              <div style={{ fontSize: "1.4rem", fontWeight: "bold", color: "#38bdf8" }}>{totalUsage}</div>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}