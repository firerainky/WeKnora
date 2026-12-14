package session

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestTechnicalReviewSourcesAcceptManualWithoutCustomerArchive(t *testing.T) {
	req := technicalReviewRequest{
		InputKind: "manual",
		Sources: []briefSource{
			{ID: 1, Kind: "manual", Title: "手动录入", Excerpt: "InP 刻蚀，刻蚀速率 ≥2.0 μm/min。"},
			{ID: 2, Kind: "capability", Title: "工艺资料", Excerpt: "NE550 InP 刻蚀实测 1762 nm/min。"},
		},
	}
	sources, err := technicalReviewSources(req)
	require.NoError(t, err)
	require.Equal(t, "manual", sources[1].Kind)
	require.Equal(t, "manual", req.modelInput().InputKind)

	for _, legacyKind := range []string{"unrecorded", "hypothetical"} {
		req.InputKind = legacyKind
		_, err = technicalReviewSources(req)
		require.NoError(t, err)
		require.Equal(t, "manual", req.modelInput().InputKind)
	}

	req.InputKind = "archive"
	_, err = technicalReviewSources(req)
	require.Error(t, err)

	req.Sources[0].Kind = "report"
	_, err = technicalReviewSources(req)
	require.NoError(t, err)
	require.Equal(t, "archive", req.modelInput().InputKind)
}

func TestTechnicalReviewRequiresVerbatimEvidenceAndMeasurement(t *testing.T) {
	sources := map[int]briefSource{
		1: {Kind: "manual", Excerpt: "InP 刻蚀速率 ≥2.0 μm/min"},
		2: {Kind: "capability", Excerpt: "NE550 InP 刻蚀实测 1762 nm/min"},
	}
	const good = `{"requirements":[{"label":"刻蚀速率","source_id":1,"quote":"InP 刻蚀速率 ≥2.0 μm/min","evidence":{"source_id":2,"quote":"NE550 InP 刻蚀实测 1762 nm/min","model":"NE550","conditions":"InP 实测数据","comparison":{"target":"≥2.0 μm/min","observed":"1762 nm/min"}}}],"questions":[]}`
	result, err := parseTechnicalReview(good, sources)
	require.NoError(t, err)
	require.Equal(t, "1762 nm/min", result.Requirements[0].Evidence.Comparison.Observed)

	sources[2] = briefSource{Kind: "capability", Excerpt: "NLD-570 InP 刻蚀实测 1762 nm/min"}
	partial, err := parseTechnicalReview(good, sources)
	require.NoError(t, err)
	require.Len(t, partial.Requirements, 1)
	require.Nil(t, partial.Requirements[0].Evidence)
	require.Equal(t, 2, partial.Requirements[0].RelatedSourceID)
	require.True(t, partial.NeedsClarification)
}

func TestTechnicalReviewAcceptsClarificationOnly(t *testing.T) {
	result, err := parseTechnicalReview(`{"requirements":[],"questions":["请确认材料和目标刻蚀深度。"]}`, nil)
	require.NoError(t, err)
	require.Len(t, result.Questions, 1)
}

func TestTechnicalReviewKeepsLeadAndDiscardsRFQRequirements(t *testing.T) {
	sources := map[int]briefSource{
		1: {ID: 1, Kind: "lead", Excerpt: "金属➕酸化物➕DEGASのエッチング"},
		2: {ID: 2, Kind: "capability", Excerpt: "Temperature Uniformly Range<=20℃ TC wafer，17 points"},
	}
	const mixed = `{"requirements":[
		{"label":"微显示刻蚀","source_id":1,"quote":"金属➕酸化物➕DEGASのエッチング","evidence":null},
		{"label":"Degas 温度均匀性","source_id":2,"quote":"Temperature Uniformly Range<=20℃ TC wafer，17 points","evidence":null}
	],"questions":["Degas 温度是不是 ≤20℃？"]}`
	result, err := parseTechnicalReview(mixed, sources)
	require.NoError(t, err)
	require.True(t, result.NeedsClarification)
	require.Len(t, result.Requirements, 1)
	require.Equal(t, 1, result.Requirements[0].SourceID)
	require.Len(t, result.Questions, 2)
	require.NotContains(t, result.Questions[0]+result.Questions[1], "20℃")
}

func TestTechnicalReviewRejectsVagueDemandEvenWithDetailedReference(t *testing.T) {
	req := technicalReviewRequest{
		Subject: "微显示领域金属、氧化物及DEGAS刻蚀设备需求", InputKind: "archive",
		Sources: []briefSource{
			{ID: 1, Kind: "lead", Excerpt: "金属➕酸化物➕DEGASのエッチング"},
			{ID: 2, Kind: "capability", Excerpt: "Temperature Uniformly Range<=20℃ TC wafer，17 points"},
		},
	}
	require.False(t, req.hasReviewableDemand())
	req.Sources[0].Excerpt = "同一份报告其他项目的刻蚀深度 70 μm"
	require.False(t, req.hasReviewableDemand())
	req.SavedConditions = []string{"蓝宝石刻蚀目标深度 70 μm"}
	require.True(t, req.hasReviewableDemand())

	req.InputKind = "manual"
	req.Sources[0] = briefSource{ID: 1, Kind: "manual", Excerpt: "请推荐一台刻蚀设备"}
	require.False(t, req.hasReviewableDemand())
	req.Sources[0].Excerpt = "InP 刻蚀速率 ≥2.0 μm/min"
	require.True(t, req.hasReviewableDemand())
}

func TestTechnicalReviewContextMustBeGroundedInItsOwnQuote(t *testing.T) {
	const target = "SiO2 玻璃基 磁控溅射，膜厚均匀性 WIW ≤2%"
	const measured = "NE550 TiO2 玻璃基 蒸镀，膜厚均匀性 WTW ±1%"
	sources := map[int]briefSource{
		1: {ID: 1, Kind: "lead", Excerpt: target},
		2: {ID: 2, Kind: "capability", Excerpt: measured},
	}
	const output = `{"requirements":[{"label":"膜厚均匀性","source_id":1,
		"quote":"SiO2 玻璃基 磁控溅射，膜厚均匀性 WIW ≤2%",
		"context":{"metric":"膜厚均匀性","material":"Si","substrate":"玻璃基","process":"磁控溅射","measurement":"WIW"},
		"evidence":{"model":"NE550","source_id":2,"quote":"NE550 TiO2 玻璃基 蒸镀，膜厚均匀性 WTW ±1%","conditions":"参考数据",
		"context":{"metric":"膜厚均匀性","material":"TiO2","process":"蒸镀","measurement":"WIW"}}}],"questions":[]}`
	result, err := parseTechnicalReview(output, sources)
	require.NoError(t, err)
	require.True(t, result.NeedsClarification)
	require.Empty(t, result.Requirements[0].Context.Material)
	require.Equal(t, "磁控溅射", result.Requirements[0].Context.Process)
	require.Equal(t, "TiO2", result.Requirements[0].Evidence.Context.Material)
	require.Empty(t, result.Requirements[0].Evidence.Context.Measurement)
}
