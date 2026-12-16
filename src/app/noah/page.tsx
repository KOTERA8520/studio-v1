[
  {
    "search": "  const [engineMode, setEngineMode] = useState<'ultra' | 'pro'>('ultra');\n\n  const [isDriveConnected, setIsDriveConnected] = useState(false);",
    "replace": "  const [engineMode, setEngineMode] = useState<'ultra' | 'pro'>('ultra');\n  const [creditBalance, setCreditBalance] = useState<string>('조회중...');\n  const [creditStatusColor, setCreditStatusColor] = useState<string>('#94a3b8');\n\n  const [isDriveConnected, setIsDriveConnected] = useState(false);"
  },
  {
    "search": "  useEffect(() => {\n    if (isHydrated && isAuthorized) {\n      fetchSessionsFromDrive({ autoOpenLatestIfFresh: true });\n    }\n  }, [isHydrated, isAuthorized, fetchSessionsFromDrive]);",
    "replace": "  useEffect(() => {\n    if (isHydrated && isAuthorized) {\n      fetchSessionsFromDrive({ autoOpenLatestIfFresh: true });\n\n      // 실시간 크레딧 잔액 조회\n      fetch('/api/credit')\n        .then((res) => res.json())\n        .then((data) => {\n          if (data.error) throw new Error(data.error);\n          const rem = parseFloat(data.remaining);\n          setCreditBalance(`$${rem.toFixed(2)}`);\n          setCreditStatusColor(rem >= 10.0 ? '#22c55e' : '#eab308');\n        })\n        .catch(() => {\n          setCreditBalance('연동실패');\n          setCreditStatusColor('#f43f5e');\n        });\n    }\n  }, [isHydrated, isAuthorized, fetchSessionsFromDrive]);"
  },
  {
    "search": "              <span className=\"hidden md:inline-block text-[10px] bg-cyan-950 text-cyan-300 border border-cyan-700/60 px-2 py-0.5 rounded shrink-0\">\n                폴더: {DRIVE_FOLDER_LABEL}\n              </span>\n            </h1>",
    "replace": "              <span className=\"hidden md:inline-block text-[10px] bg-cyan-950 text-cyan-300 border border-cyan-700/60 px-2 py-0.5 rounded shrink-0\">\n                폴더: {DRIVE_FOLDER_LABEL}\n              </span>\n              <div\n                className=\"inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-slate-700 bg-slate-900 text-[10px] shrink-0 font-mono\"\n                title=\"OpenRouter 실시간 가용 크레딧\"\n              >\n                <span\n                  className=\"w-1.5 h-1.5 rounded-full inline-block\"\n                  style={{ backgroundColor: creditStatusColor, boxShadow: `0 0 6px ${creditStatusColor}` }}\n                />\n                <span className=\"text-slate-400 font-semibold\">Credit:</span>\n                <span className=\"font-bold text-cyan-300\">{creditBalance}</span>\n              </div>\n            </h1>"
  }
]