# 题库全解（真实题头变体：## 题 Q1 / ### 例题：标题）

## 1.1 示例节

**承接上文**：块全景给了范围，本节起讲。

正文一段。

| 题号 | 题面 |
|---|---|
| Q1 | 找出电影公司 MGM 的地址。 |
| Q2 | 查询 PC 的平均速度。 |

## 题 Q1

#### 题干

找出 MGM 的地址。

#### 答题步骤

1. 定位 Studio 表
2. 按 name 过滤
3. 取 address

#### 答案

```sql
SELECT address FROM Studio WHERE name='MGM';
```

### 例题：求平均速度

#### 题干

PC 的平均速度。

#### 答题步骤

1. 取 PC 表
2. 用 AVG 聚合 speed

#### 答案

```sql
SELECT AVG(speed) FROM PC;
```
