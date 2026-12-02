# 题库全解

## 1.1 示例节

正文一段。

| 题号 | 题面 |
|---|---|
| Q1 | 找出电影公司 MGM 的地址。 |
| Q2 | 查询 PC 的平均速度。 |

### 题 1

#### 题干

Q1 找出电影公司 MGM 的地址。

#### 答题步骤

1. 定位 Studio 表
2. 按 name 过滤
3. 取 address

#### 答案

```sql
SELECT address FROM Studio WHERE name='MGM';
```

### 题 2

#### 题干

Q2 查询 PC 的平均速度。

#### 答题步骤

1. 取 PC 表
2. 用 AVG 聚合 speed

#### 答案

```sql
SELECT AVG(speed) FROM PC;
```
